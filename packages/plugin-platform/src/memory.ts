import {
  emptyStandardState,
  type StandardState,
  type StandardPluginStore
} from './standard-types.js';
import type { InstallationPatch, PluginPlatformStore } from './port.js';
import type { PluginInstallationRecord, PluginPackageRecord } from './types.js';

function applyPatch(
  record: PluginInstallationRecord,
  patch: InstallationPatch
): PluginInstallationRecord {
  return {
    ...record,
    desiredState: patch.desiredState ?? record.desiredState,
    observedState: patch.observedState ?? record.observedState,
    activatedAt: patch.activatedAt === undefined ? record.activatedAt : patch.activatedAt,
    revokedAt: patch.revokedAt === undefined ? record.revokedAt : patch.revokedAt,
    revokeReason: patch.revokeReason === undefined ? record.revokeReason : patch.revokeReason,
    lastError: patch.lastError === undefined ? record.lastError : patch.lastError,
    controlVersion: record.controlVersion + 1,
    updatedAt: patch.updatedAt
  };
}

/**
 * In-memory store: tests and single-process development. The contract suite
 * runs identically against the PostgreSQL store — including CAS semantics.
 */
export class InMemoryPluginPlatformStore implements PluginPlatformStore, StandardPluginStore {
  readonly standardDurability = 'memory' as const;
  private readonly standard = new Map<string, StandardState>();
  async transactStandard<T>(tenantId: string, mutate: (state: StandardState) => T): Promise<T> {
    // No awaits: clone, callback and commit form one synchronous atomic section.
    const state = structuredClone(this.standard.get(tenantId) ?? emptyStandardState());
    state.packages = structuredClone(
      [...this.packages.values()].filter(
        (row) => row.tenantId === tenantId && row.sourceNamespace === 'agent-plugins'
      )
    );
    state.installations = structuredClone(
      [...this.installations.values()].filter(
        (row) => row.tenantId === tenantId && state.packages.some((pkg) => pkg.id === row.packageId)
      )
    );
    const result = mutate(state);
    const output = structuredClone(result);
    const committed = structuredClone(state);
    for (const row of committed.installations) {
      const collision = [...this.installations.values()].find(
        (old) =>
          old.tenantId === tenantId &&
          old.idempotencyKey === row.idempotencyKey &&
          old.id !== row.id
      );
      if (collision) throw new Error('Installation idempotency collision');
    }
    for (const row of committed.packages) this.packages.set(row.id, row);
    for (const row of committed.installations) this.installations.set(row.id, row);
    this.standard.set(tenantId, committed);
    return output;
  }
  private readonly packages = new Map<string, PluginPackageRecord>();
  private readonly installations = new Map<string, PluginInstallationRecord>();

  async insertPackage(record: PluginPackageRecord): Promise<void> {
    this.packages.set(record.id, { ...record });
  }

  async findPackage(tenantId: string, id: string): Promise<PluginPackageRecord | undefined> {
    const record = this.packages.get(id);
    return record && record.tenantId === tenantId ? { ...record } : undefined;
  }

  async findPackageVersion(
    tenantId: string,
    sourceNamespace: string,
    packageKey: string,
    version: string
  ): Promise<PluginPackageRecord | undefined> {
    return [...this.packages.values()].find(
      (pkg) =>
        pkg.tenantId === tenantId &&
        pkg.sourceNamespace === sourceNamespace &&
        pkg.packageKey === packageKey &&
        pkg.version === version
    );
  }

  async listPackages(tenantId: string): Promise<PluginPackageRecord[]> {
    return [...this.packages.values()]
      .filter((pkg) => pkg.tenantId === tenantId)
      .map((pkg) => ({ ...pkg }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async insertInstallation(record: PluginInstallationRecord): Promise<void> {
    this.installations.set(record.id, { ...record });
  }

  async findInstallation(
    tenantId: string,
    id: string
  ): Promise<PluginInstallationRecord | undefined> {
    const record = this.installations.get(id);
    return record && record.tenantId === tenantId ? { ...record } : undefined;
  }

  async findInstallationByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string
  ): Promise<PluginInstallationRecord | undefined> {
    const record = [...this.installations.values()].find(
      (entry) => entry.tenantId === tenantId && entry.idempotencyKey === idempotencyKey
    );
    return record ? { ...record } : undefined;
  }

  async updateInstallation(
    tenantId: string,
    id: string,
    expectedControlVersion: number,
    patch: InstallationPatch
  ): Promise<boolean> {
    const record = this.installations.get(id);
    if (!record || record.tenantId !== tenantId) return false;
    if (record.controlVersion !== expectedControlVersion) return false; // CAS
    this.installations.set(id, applyPatch(record, patch));
    return true;
  }

  async listInstallations(tenantId: string): Promise<PluginInstallationRecord[]> {
    return [...this.installations.values()]
      .filter((entry) => entry.tenantId === tenantId)
      .map((entry) => ({ ...entry }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }
}
