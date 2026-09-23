import { newEntityId } from '@keeco/ids';
import type { PluginActivationHandle, PluginActivator } from './activation.js';
import { lockDependencies } from './dependencies.js';
import type { PluginPlatformStore } from './port.js';
import { PluginPlatformError, assertValidDigest, assertValidVersion } from './types.js';
import type {
  PluginDependency,
  PluginInstallationRecord,
  PluginPackageRecord,
  PluginScopeKind,
  PluginTrust
} from './types.js';

/**
 * Plugin lifecycle service (P10 batch 1). Synchronous transitions on durable
 * rows — the legacy runtime sagas (staged executions, leases, fences) arrive
 * with P07/P13; what must already hold here:
 * - import never executes anything (metadata rows only);
 * - every mutation is control_version CAS (legacy expectedControlVersion);
 * - install is idempotent per (tenant, idempotencyKey) — replay returns the
 *   first record unchanged;
 * - only 'trusted' packages activate in-process (Cordis assembly is batch 3);
 *   untrusted packages are import-only until P07 isolated hosting lands;
 * - uninstall tombstones; audit rows are never deleted;
 * - cross-tenant reads/writes fail closed (all queries are tenant-scoped).
 */

export interface RegisterPackageInput {
  readonly tenantId: string;
  readonly sourceNamespace: string;
  readonly packageKey: string;
  readonly version: string;
  readonly digest: string;
  readonly kind: string;
  readonly trust?: PluginTrust;
  readonly manifest?: Record<string, unknown>;
  readonly dependencies?: PluginDependency[];
}

export interface InstallInput {
  readonly tenantId: string;
  readonly packageId: string;
  readonly scopeKind: PluginScopeKind;
  readonly scopeId?: string | null;
  readonly idempotencyKey: string;
}

export interface InstallResult {
  readonly installation: PluginInstallationRecord;
  /** True when the idempotency key replayed an earlier install. */
  readonly replayed: boolean;
}

export interface PluginPlatformServiceOptions {
  /**
   * Execution assembly for trusted packages. Absent = state-only mode: enable
   * flips state without loading anything (development profile). When present,
   * activation failures roll the row to 'failed' with a sanitized reason, and
   * disable/uninstall confirm actual release before transitioning.
   */
  readonly activator?: PluginActivator | null;
  readonly now?: () => Date;
}

export class PluginPlatformService {
  private readonly store: PluginPlatformStore;
  private readonly activator: PluginActivator | null;
  private readonly now: () => Date;
  /** Live activation handles, process-local by definition (in-process assembly). */
  private readonly handles = new Map<string, PluginActivationHandle>();

  constructor(store: PluginPlatformStore, options: PluginPlatformServiceOptions = {}) {
    this.store = store;
    this.activator = options.activator ?? null;
    this.now = options.now ?? (() => new Date());
  }

  /** A persisted active row alone does not prove this process owns its resources. */
  isOwnedActive(id: string): boolean {
    return this.handles.has(id);
  }

  /** Release process-owned scopes on shutdown without changing desired state. */
  async close(): Promise<void> {
    const settled = await Promise.allSettled(
      [...this.handles].map(async ([id, handle]) => {
        await handle.release();
        this.handles.delete(id);
      })
    );
    const failed = settled.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (failed.length)
      throw new AggregateError(
        failed.map((result) => result.reason),
        'Plugin scopes were not fully released'
      );
  }

  /** Reassemble a previously active installation after process restart. */
  async resumeActive(tenantId: string, id: string): Promise<PluginInstallationRecord> {
    const installation = await this.requireInstallation(tenantId, id);
    if (
      installation.desiredState !== 'enabled' ||
      installation.observedState !== 'active' ||
      installation.revokedAt !== null
    ) {
      throw new PluginPlatformError('plugin_invalid_state', 'installation is not active');
    }
    if (this.handles.has(id)) return installation;
    const pkg = await this.requirePackage(tenantId, installation.packageId);
    if (pkg.trust !== 'trusted' || pkg.status !== 'available' || !this.activator) {
      throw new PluginPlatformError(
        'plugin_activation_failed',
        'active installation cannot be reassembled in this process'
      );
    }
    try {
      this.handles.set(id, await this.activator.activate(pkg, installation));
    } catch (error) {
      await this.store.updateInstallation(tenantId, id, installation.controlVersion, {
        observedState: 'failed',
        lastError: error instanceof Error ? error.name : 'activation_error',
        updatedAt: this.now().toISOString()
      });
      throw new PluginPlatformError(
        'plugin_activation_failed',
        'active installation reassembly failed; installation is marked failed'
      );
    }
    return installation;
  }

  /** Import metadata. No code runs, no bytes are fetched (P13 owns bytes). */
  async registerPackage(input: RegisterPackageInput): Promise<PluginPackageRecord> {
    if (input.sourceNamespace === 'agent-plugins')
      throw new PluginPlatformError('plugin_invalid_state', 'Use the standard package service');
    assertValidDigest(input.digest);
    assertValidVersion(input.version);
    const existing = await this.store.findPackageVersion(
      input.tenantId,
      input.sourceNamespace,
      input.packageKey,
      input.version
    );
    if (existing) {
      throw new PluginPlatformError(
        'plugin_conflict',
        `package ${input.sourceNamespace}/${input.packageKey}@${input.version} already imported`
      );
    }
    const record: PluginPackageRecord = {
      id: newEntityId(),
      tenantId: input.tenantId,
      sourceNamespace: input.sourceNamespace,
      packageKey: input.packageKey,
      version: input.version,
      digest: input.digest,
      kind: input.kind,
      trust: input.trust ?? 'untrusted',
      manifest: input.manifest ?? {},
      dependencies: input.dependencies ?? [],
      status: 'available',
      createdAt: this.now().toISOString()
    };
    await this.store.insertPackage(record);
    return record;
  }

  async listPackages(tenantId: string): Promise<PluginPackageRecord[]> {
    return this.store.listPackages(tenantId);
  }

  /**
   * Install: dependency lock (cycle/missing/conflict all block), one active
   * installation per package key per tenant, idempotent on the caller's key.
   * New installs land disabled — activation is a separate explicit step.
   */
  async install(input: InstallInput): Promise<InstallResult> {
    const replay = await this.store.findInstallationByIdempotencyKey(
      input.tenantId,
      input.idempotencyKey
    );
    if (replay) {
      await this.requireInstallation(input.tenantId, replay.id);
      return { installation: replay, replayed: true };
    }

    const pkg = await this.requirePackage(input.tenantId, input.packageId);
    if (pkg.status === 'withdrawn') {
      throw new PluginPlatformError(
        'plugin_withdrawn',
        `package ${pkg.sourceNamespace}/${pkg.packageKey}@${pkg.version} was withdrawn`
      );
    }
    if (input.scopeKind !== 'tenant' && !input.scopeId) {
      throw new PluginPlatformError(
        'plugin_invalid_state',
        `scope ${input.scopeKind} requires a scopeId`
      );
    }
    // Dependency resolution runs before any write: a failed resolve leaves
    // no half-install behind.
    await lockDependencies(this.store, input.tenantId, pkg);

    const installations = await this.store.listInstallations(input.tenantId);
    const siblings = await Promise.all(
      installations.map(async (entry) => ({
        entry,
        pkg: await this.store.findPackage(input.tenantId, entry.packageId)
      }))
    );
    const duplicate = siblings.find(
      ({ entry, pkg: other }) =>
        other?.sourceNamespace === pkg.sourceNamespace &&
        other.packageKey === pkg.packageKey &&
        entry.observedState !== 'tombstoned'
    );
    if (duplicate) {
      throw new PluginPlatformError(
        'plugin_conflict',
        `${pkg.sourceNamespace}/${pkg.packageKey} is already installed (${duplicate.entry.id})`
      );
    }

    const now = this.now().toISOString();
    const record: PluginInstallationRecord = {
      id: newEntityId(),
      tenantId: input.tenantId,
      packageId: pkg.id,
      scopeKind: input.scopeKind,
      scopeId: input.scopeKind === 'tenant' ? null : (input.scopeId ?? null),
      desiredState: 'disabled',
      observedState: 'installed_disabled',
      controlVersion: 1,
      idempotencyKey: input.idempotencyKey,
      activatedAt: null,
      revokedAt: null,
      revokeReason: null,
      lastError: null,
      createdAt: now,
      updatedAt: now
    };
    await this.store.insertInstallation(record);
    return { installation: record, replayed: false };
  }

  /**
   * Activate: trusted packages only (Cordis in-process assembly is batch 3;
   * untrusted code never runs in the API process). All resolved dependencies
   * must have a live installation. CAS on expectedControlVersion.
   */
  async enable(
    tenantId: string,
    id: string,
    expectedControlVersion: number
  ): Promise<PluginInstallationRecord> {
    const installation = await this.requireInstallation(tenantId, id);
    if (installation.observedState === 'tombstoned') {
      throw new PluginPlatformError('plugin_invalid_state', 'installation was uninstalled');
    }
    if (installation.observedState === 'active')
      return this.activator ? this.resumeActive(tenantId, id) : installation;
    const pkg = await this.requirePackage(tenantId, installation.packageId);
    if (pkg.trust !== 'trusted') {
      throw new PluginPlatformError(
        'plugin_untrusted_activation',
        'untrusted packages cannot activate in the API process; isolated hosting is P07 scope'
      );
    }
    const lock = await lockDependencies(this.store, tenantId, pkg);
    const installations = await this.store.listInstallations(tenantId);
    for (const entry of lock.entries) {
      if (entry.packageId === pkg.id) continue;
      const live = installations.find(
        (candidate) =>
          candidate.packageId === entry.packageId && candidate.observedState !== 'tombstoned'
      );
      if (!live) {
        throw new PluginPlatformError(
          'plugin_dependency_missing',
          `dependency ${entry.sourceNamespace}/${entry.packageKey}@${entry.version} is not installed`
        );
      }
    }
    const applied = await this.store.updateInstallation(tenantId, id, expectedControlVersion, {
      desiredState: 'enabled',
      observedState: 'active',
      activatedAt: this.now().toISOString(),
      lastError: null,
      updatedAt: this.now().toISOString()
    });
    if (!applied) this.throwConflict(id, expectedControlVersion);
    if (this.activator) {
      try {
        const handle = await this.activator.activate(
          pkg,
          await this.requireInstallation(tenantId, id)
        );
        this.handles.set(id, handle);
      } catch (error) {
        // Assembly failed after the state landed: roll the row to 'failed'
        // with a sanitized reason so operators see the truth, not a phantom
        // 'active'. The installation can be re-enabled (retry) or disabled.
        const current = await this.requireInstallation(tenantId, id);
        await this.store.updateInstallation(tenantId, id, current.controlVersion, {
          observedState: 'failed',
          lastError: error instanceof Error ? error.name : 'activation_error',
          updatedAt: this.now().toISOString()
        });
        throw new PluginPlatformError(
          'plugin_activation_failed',
          'plugin assembly failed; the installation is marked failed'
        );
      }
    }
    return await this.requireInstallation(tenantId, id);
  }

  /**
   * Release the live handle BEFORE the state moves: a failed release marks
   * the row 'failed' and keeps the plugin active — never report disabled
   * while resources are still held (resource owners confirm actual cleanup).
   */
  private async releaseHandle(
    tenantId: string,
    installation: PluginInstallationRecord
  ): Promise<void> {
    const handle = this.handles.get(installation.id);
    if (!handle) return;
    try {
      await handle.release();
      this.handles.delete(installation.id);
    } catch (error) {
      const current = await this.requireInstallation(tenantId, installation.id);
      await this.store.updateInstallation(tenantId, installation.id, current.controlVersion, {
        observedState: 'failed',
        lastError: error instanceof Error ? error.name : 'release_error',
        updatedAt: this.now().toISOString()
      });
      throw new PluginPlatformError(
        'plugin_release_failed',
        'plugin resources were not released; the installation is marked failed and stays active'
      );
    }
  }

  async disable(
    tenantId: string,
    id: string,
    expectedControlVersion: number
  ): Promise<PluginInstallationRecord> {
    const installation = await this.requireInstallation(tenantId, id);
    if (installation.observedState === 'tombstoned') {
      throw new PluginPlatformError('plugin_invalid_state', 'installation was uninstalled');
    }
    if (installation.controlVersion !== expectedControlVersion) {
      this.throwConflict(id, expectedControlVersion);
    }
    await this.releaseHandle(tenantId, installation);
    const applied = await this.store.updateInstallation(tenantId, id, expectedControlVersion, {
      desiredState: 'disabled',
      observedState: 'installed_disabled',
      activatedAt: null,
      updatedAt: this.now().toISOString()
    });
    if (!applied) this.throwConflict(id, expectedControlVersion);
    return this.requireInstallation(tenantId, id);
  }

  /** Uninstall tombstones the row; audit history is never deleted. */
  async uninstall(
    tenantId: string,
    id: string,
    expectedControlVersion: number,
    reason: string
  ): Promise<PluginInstallationRecord> {
    const installation = await this.requireInstallation(tenantId, id);
    if (installation.observedState === 'tombstoned') return installation; // idempotent
    if (installation.controlVersion !== expectedControlVersion) {
      this.throwConflict(id, expectedControlVersion);
    }
    await this.releaseHandle(tenantId, installation);
    const applied = await this.store.updateInstallation(tenantId, id, expectedControlVersion, {
      desiredState: 'uninstalled',
      observedState: 'tombstoned',
      activatedAt: null,
      revokedAt: this.now().toISOString(),
      revokeReason: reason,
      updatedAt: this.now().toISOString()
    });
    if (!applied) this.throwConflict(id, expectedControlVersion);
    return this.requireInstallation(tenantId, id);
  }

  async listInstallations(tenantId: string): Promise<PluginInstallationRecord[]> {
    return this.store.listInstallations(tenantId);
  }

  private async requirePackage(tenantId: string, id: string): Promise<PluginPackageRecord> {
    const pkg = await this.store.findPackage(tenantId, id);
    if (!pkg) throw new PluginPlatformError('plugin_not_found', `package ${id} not found`);
    if (pkg.sourceNamespace === 'agent-plugins')
      throw new PluginPlatformError('plugin_invalid_state', 'Use the standard package lifecycle');
    return pkg;
  }

  private async requireInstallation(
    tenantId: string,
    id: string
  ): Promise<PluginInstallationRecord> {
    const installation = await this.store.findInstallation(tenantId, id);
    if (!installation) {
      throw new PluginPlatformError('plugin_not_found', `installation ${id} not found`);
    }
    await this.requirePackage(tenantId, installation.packageId);
    return installation;
  }

  private throwConflict(id: string, expected: number): never {
    throw new PluginPlatformError(
      'plugin_control_version_conflict',
      `installation ${id} control_version is no longer ${expected}; refetch and retry`
    );
  }
}
