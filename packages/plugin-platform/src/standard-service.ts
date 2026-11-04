import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { PluginInstallationRecord, PluginScopeKind } from './types.js';
import type {
  StandardActor,
  StandardAuthorizationTarget,
  StandardAction,
  StandardAuthority,
  StandardArtifactPort,
  StandardPackageSupply,
  StandardPluginStore,
  StandardState,
  StandardRevision,
  StandardAssetRecord,
  StandardResourceOwner,
  StandardResourceContext,
  StandardAcquisition,
  StandardControl
} from './standard-types.js';
import { StandardPluginError, StandardResourceDrainPending } from './standard-types.js';

const hash = (bytes: Uint8Array | string): string =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const fail = (code: StandardPluginError['code'], message: string): never => {
  throw new StandardPluginError(code, message);
};
async function ownerOperation<T>(
  owner: StandardResourceOwner,
  phase: 'activation_failed' | 'release_failed',
  run: () => Promise<T>
): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    if (cause instanceof StandardPluginError || cause instanceof StandardResourceDrainPending)
      throw cause;
    throw new StandardPluginError(
      phase,
      'Plugin component operation failed',
      owner.failureReason?.(cause) ?? 'component_failed'
    );
  }
}
function revision(state: StandardState, packageId: string): StandardRevision {
  return (
    state.revisions.find((row) => row.packageId === packageId) ??
    fail('not_found', 'Standard revision not found')
  );
}
function installation(
  state: StandardState,
  id: string
): { row: StandardState['installations'][number]; control: StandardControl } {
  const row =
    state.installations.find((value) => value.id === id) ??
    fail('not_found', 'Standard installation not found');
  const control =
    state.controls.find((value) => value.installationId === id) ??
    fail('not_found', 'Standard control not found');
  return { row, control };
}
function cas(row: PluginInstallationRecord, expected: number): void {
  if (!Number.isSafeInteger(expected) || row.controlVersion !== expected)
    fail('cas_conflict', 'Installation control version changed');
}
export interface StandardPluginServiceOptions {
  artifacts: StandardArtifactPort;
  authority: StandardAuthority;
  /** Explicit component owners; this service never evaluates package code or claims state-only activation. */
  owners?: Partial<
    Record<
      'agent-skill' | 'mcp-server' | 'trusted-service' | 'session-command',
      StandardResourceOwner
    >
  >;
  now?: () => Date;
}
export class StandardPluginService {
  readonly durability: StandardPluginStore['standardDurability'];
  private readonly now: () => Date;
  private standardTransitionCursor: { tenantId: string; installationId: string } | null = null;
  constructor(
    private readonly store: StandardPluginStore,
    private readonly options: StandardPluginServiceOptions
  ) {
    this.durability = store.standardDurability;
    this.now = options.now ?? (() => new Date());
  }
  private async authorize(
    actor: StandardActor,
    action: StandardAction,
    target: StandardAuthorizationTarget = {}
  ): Promise<void> {
    if (
      !actor.tenantId ||
      !actor.subjectId ||
      !['user', 'service'].includes(actor.subjectKind) ||
      !(await this.options.authority.authorize(actor, action, target))
    )
      fail('unauthorized', 'Current actor is not authorized');
  }
  async assertAction(
    actor: StandardActor,
    action: StandardAction,
    target: StandardAuthorizationTarget = {}
  ): Promise<void> {
    return this.authorize(actor, action, target);
  }
  private audit(
    state: StandardState,
    actor: StandardActor,
    action: string,
    row?: PluginInstallationRecord,
    detail: Record<string, unknown> = {}
  ): void {
    state.audits.push({
      id: newEntityId(),
      tenantId: actor.tenantId,
      actorId: actor.subjectId,
      actorKind: actor.subjectKind,
      action,
      installationId: row?.id ?? null,
      packageId: row?.packageId ?? null,
      at: this.now().toISOString(),
      detail: { ...(row ? { controlVersion: row.controlVersion } : {}), ...detail }
    });
  }
  private async checkAssets(actor: StandardActor, assets: StandardAssetRecord[]): Promise<void> {
    for (const asset of assets) {
      let found: Awaited<ReturnType<StandardArtifactPort['get']>>;
      try {
        found = await this.options.artifacts.get(actor.tenantId, asset.artifactId);
      } catch {
        return fail('asset_unavailable', 'Bound artifact is unavailable');
      }
      if (
        found.id !== asset.artifactId ||
        found.tenantId !== actor.tenantId ||
        found.status !== 'available' ||
        found.digest !== asset.digest ||
        found.sizeBytes !== asset.sizeBytes
      )
        fail('asset_unavailable', 'Bound artifact tenant, readiness or bytes changed');
    }
  }
  /** Supply must be produced by the imports parser/reader adapter, never request-body descriptors. */
  async importPackage(
    actor: StandardActor,
    supplied: StandardPackageSupply,
    idempotencyKey: string,
    expectedHeadDigest: string | null = null
  ): Promise<StandardRevision> {
    // Copy before the first await: a caller cannot mutate uploaded bytes/descriptors mid-import.
    const supply = structuredClone(supplied);
    this.validateSupply(supply);
    if (!idempotencyKey || idempotencyKey.length > 200)
      fail('invalid_package', 'Invalid idempotency key');
    await this.authorize(actor, 'import', { packageKey: supply.packageKey });
    const job = await this.store.transactStandard(actor.tenantId, (state) => {
      const old = state.imports.find((value) => value.idempotencyKey === idempotencyKey);
      if (old) {
        if (
          old.digest !== supply.digest ||
          old.packageKey !== supply.packageKey ||
          old.expectedHeadDigest !== expectedHeadDigest
        )
          fail('conflict', 'Import key refers to another request');
        return old;
      }
      const created = {
        id: newEntityId(),
        tenantId: actor.tenantId,
        idempotencyKey,
        digest: supply.digest,
        packageKey: supply.packageKey,
        expectedHeadDigest,
        status: 'uploading' as const,
        assets: [],
        packageId: null,
        error: null,
        createdAt: this.now().toISOString(),
        updatedAt: this.now().toISOString()
      };
      state.imports.push(created);
      return created;
    });
    if (job.status === 'completed' && job.packageId) {
      const existing = await this.store.transactStandard(actor.tenantId, (state) =>
        revision(state, job.packageId!)
      );
      await this.checkAssets(actor, existing.assets);
      await this.authorize(actor, 'import', { packageKey: supply.packageKey });
      return existing;
    }
    try {
      const existing = await this.store.transactStandard(actor.tenantId, (state) =>
        state.revisions.find(
          (row) => row.packageKey === supply.packageKey && row.digest === supply.digest
        )
      );
      const assets: StandardAssetRecord[] = [];
      if (existing) {
        await this.checkAssets(actor, existing.assets);
        assets.push(...existing.assets);
      } else
        for (const file of supply.files) {
          const uploaded = await this.options.artifacts.put({
            tenantId: actor.tenantId,
            name: file.path.length <= 500 ? file.path : `standard-${hash(file.path).slice(7)}`,
            mediaType: file.mediaType,
            createdBy: actor.subjectId,
            idempotencyKey: `standard:${job.id}:${hash(file.path)}`,
            expectedDigest: file.digest,
            content: (async function* () {
              yield file.content;
            })()
          });
          const asset = {
            path: file.path,
            artifactId: uploaded.record.id,
            digest: file.digest,
            sizeBytes: file.content.byteLength
          };
          await this.checkAssets(actor, [asset]);
          assets.push(asset);
          await this.store.transactStandard(actor.tenantId, (state) => {
            const current = state.imports.find((row) => row.id === job.id)!;
            if (!current.assets.some((row) => row.path === asset.path)) current.assets.push(asset);
            current.updatedAt = this.now().toISOString();
          });
        }
      await this.checkAssets(actor, assets);
      await this.authorize(actor, 'import', { packageKey: supply.packageKey });
      return await this.store.transactStandard(actor.tenantId, (state) => {
        const current = state.imports.find((row) => row.id === job.id)!;
        const same = state.revisions.find(
          (row) => row.packageKey === supply.packageKey && row.digest === supply.digest
        );
        let result = same;
        if (!result) {
          const head = state.revisions
            .filter((row) => row.packageKey === supply.packageKey)
            .sort((a, b) => b.sequence - a.sequence)[0];
          if ((head?.digest ?? null) !== expectedHeadDigest)
            fail('conflict', 'Package head changed; review and supply its explicit digest');
          const packageId = newEntityId();
          result = {
            packageId,
            tenantId: actor.tenantId,
            packageKey: supply.packageKey,
            digest: supply.digest,
            sequence: (head?.sequence ?? 0) + 1,
            originalVersion: supply.originalVersion,
            originalManifest: supply.originalManifest,
            directories: supply.directories,
            components: supply.components,
            assets,
            createdAt: this.now().toISOString()
          };
          state.revisions.push(result);
          state.packages.push({
            id: packageId,
            tenantId: actor.tenantId,
            sourceNamespace: 'agent-plugins',
            packageKey: supply.packageKey,
            version: `content:${supply.digest}`,
            digest: supply.digest,
            kind: 'agent-plugins',
            trust: 'untrusted',
            manifest: {
              originalVersion: supply.originalVersion,
              originalManifest: supply.originalManifest,
              diagnostics: supply.diagnostics
            },
            dependencies: [],
            status: 'available',
            createdAt: result.createdAt
          });
          this.audit(state, actor, 'import', undefined, { packageId, digest: supply.digest });
        }
        current.status = 'completed';
        current.packageId = result.packageId;
        current.assets = result.assets;
        current.error = null;
        current.updatedAt = this.now().toISOString();
        return result;
      });
    } catch (error) {
      // Keep inert upload checkpoints for deterministic retry; never delete shared artifact bytes.
      await this.store
        .transactStandard(actor.tenantId, (state) => {
          const current = state.imports.find((row) => row.id === job.id)!;
          if (current.status !== 'completed') {
            current.status = 'failed';
            current.error = error instanceof StandardPluginError ? error.code : 'import_failed';
            current.updatedAt = this.now().toISOString();
          }
        })
        .catch(() => {});
      throw error;
    }
  }
  private validateSupply(supply: StandardPackageSupply): void {
    const pathOk = (path: string): boolean =>
      path.length > 0 &&
      path.length <= 1024 &&
      !path.includes('\\') &&
      ![...path].some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
      ) &&
      !path.startsWith('/') &&
      !/^[A-Za-z]:/.test(path) &&
      path.split('/').length <= 16 &&
      path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
    if (!supply.packageKey || supply.files.length > 512 || supply.directories.length > 512)
      fail('invalid_package', 'Invalid package inventory');
    let total = 0;
    const paths = new Set<string>();
    for (const file of supply.files) {
      total += file.content.byteLength;
      if (
        !pathOk(file.path) ||
        paths.has(file.path) ||
        file.content.byteLength > 2 * 1024 * 1024 ||
        hash(file.content) !== file.digest ||
        file.mediaType.length > 200
      )
        fail('invalid_package', 'Invalid package bytes');
      paths.add(file.path);
    }
    if (total > 16 * 1024 * 1024 || !paths.has('plugin.json'))
      fail('invalid_package', 'Invalid package size or manifest');
    if (
      supply.directories.some((path) => !pathOk(path) || paths.has(path)) ||
      new Set(supply.directories).size !== supply.directories.length
    )
      fail('invalid_package', 'Invalid directories');
    const digest = hash(
      JSON.stringify({
        files: [...supply.files]
          .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
          .map((file) => [file.path, file.digest]),
        directories: [...supply.directories].sort()
      })
    );
    if (digest !== supply.digest) fail('invalid_package', 'Package digest mismatch');
    const ids = new Set<string>();
    for (const component of supply.components) {
      if (
        !component.id ||
        ids.has(component.id) ||
        !['agent-skill', 'mcp-server', 'trusted-service', 'session-command'].includes(
          component.kind
        ) ||
        component.assetPaths.some((path) => !paths.has(path))
      )
        fail('invalid_package', 'Invalid component mapping');
      ids.add(component.id);
    }
  }
  async install(
    actor: StandardActor,
    input: {
      packageId: string;
      idempotencyKey: string;
      scopeKind?: PluginScopeKind;
      scopeId?: string | null;
    }
  ): Promise<PluginInstallationRecord> {
    const scopeKind = input.scopeKind ?? 'tenant';
    const scopeId = scopeKind === 'tenant' ? null : (input.scopeId ?? null);
    if (
      !input.idempotencyKey ||
      !['tenant', 'workspace', 'user'].includes(scopeKind) ||
      (scopeKind !== 'tenant' && !scopeId)
    )
      fail('invalid_package', 'Invalid installation request');
    const target = await this.store.transactStandard(actor.tenantId, (state) =>
      revision(state, input.packageId)
    );
    const authorizationTarget = {
      packageId: target.packageId,
      packageKey: target.packageKey,
      scopeKind,
      scopeId
    };
    await this.authorize(actor, 'install', authorizationTarget);
    await this.checkAssets(actor, target.assets);
    await this.authorize(actor, 'install', authorizationTarget);
    return this.store.transactStandard(actor.tenantId, (state) => {
      const old = state.installations.find((row) => row.idempotencyKey === input.idempotencyKey);
      if (old) {
        if (
          old.packageId !== target.packageId ||
          old.scopeKind !== scopeKind ||
          old.scopeId !== scopeId
        )
          fail('conflict', 'Installation key belongs to a different request');
        return old;
      }
      const sibling = state.installations.find(
        (row) =>
          row.observedState !== 'tombstoned' &&
          row.scopeKind === scopeKind &&
          row.scopeId === scopeId &&
          revision(state, row.packageId).packageKey === target.packageKey
      );
      if (sibling) {
        if (sibling.packageId === target.packageId) return sibling;
        fail('conflict', 'Explicit upgrade required');
      }
      const now = this.now().toISOString();
      const row: PluginInstallationRecord = {
        id: newEntityId(),
        tenantId: actor.tenantId,
        packageId: target.packageId,
        scopeKind,
        scopeId,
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
      state.installations.push(row);
      state.controls.push({
        installationId: row.id,
        tenantId: actor.tenantId,
        phase: 'idle',
        operation: null,
        operationId: null,
        targetPackageId: null,
        acquisitions: [],
        reason: null
      });
      this.audit(state, actor, 'install', row);
      return row;
    });
  }
  async inspect(
    actor: StandardActor,
    id: string
  ): Promise<{
    installation: PluginInstallationRecord;
    control: StandardControl;
    revision: StandardRevision;
  }> {
    await this.authorize(actor, 'read', { installationId: id });
    return this.store.transactStandard(actor.tenantId, (state) => {
      const { row, control } = installation(state, id);
      return { installation: row, control, revision: revision(state, row.packageId) };
    });
  }
  async listRevisions(actor: StandardActor): Promise<StandardRevision[]> {
    await this.authorize(actor, 'read');
    return this.store.transactStandard(actor.tenantId, (state) =>
      structuredClone(state.revisions).sort((a, b) =>
        a.packageKey === b.packageKey
          ? b.sequence - a.sequence
          : a.packageKey.localeCompare(b.packageKey)
      )
    );
  }
  async listInstallations(actor: StandardActor): Promise<
    {
      installation: PluginInstallationRecord;
      control: StandardControl;
      revision: StandardRevision;
    }[]
  > {
    await this.authorize(actor, 'read');
    return this.store.transactStandard(actor.tenantId, (state) =>
      state.installations.map((row) => {
        const control =
          state.controls.find((value) => value.installationId === row.id) ??
          fail('not_found', 'Standard control not found');
        return structuredClone({
          installation: row,
          control,
          revision: revision(state, row.packageId)
        });
      })
    );
  }
  private owner(
    kind: 'agent-skill' | 'mcp-server' | 'trusted-service' | 'session-command'
  ): StandardResourceOwner {
    return (
      this.options.owners?.[kind] ??
      fail('owner_unavailable', `External ${kind} owner is not configured`)
    );
  }
  private context(
    actor: StandardActor,
    id: string,
    acquisition: StandardAcquisition,
    rev: StandardRevision
  ): StandardResourceContext {
    const component =
      rev.components.find((row) => row.id === acquisition.componentId) ??
      fail('not_found', 'Component not found');
    return {
      actor,
      installationId: id,
      packageId: rev.packageId,
      revisionDigest: rev.digest,
      controlVersion: acquisition.controlVersion,
      acquisitionKey: acquisition.key,
      component,
      assets: rev.assets.filter((asset) => component.assetPaths.includes(asset.path))
    };
  }
  async enable(
    actor: StandardActor,
    id: string,
    expectedControlVersion: number
  ): Promise<PluginInstallationRecord> {
    await this.authorize(actor, 'enable', { installationId: id });
    const snapshot = await this.inspect(actor, id);
    cas(snapshot.installation, expectedControlVersion);
    await this.checkAssets(actor, snapshot.revision.assets);
    for (const component of snapshot.revision.components) this.owner(component.kind);
    await this.authorize(actor, 'enable', { installationId: id });
    const operationId = newEntityId();
    return this.store.withStandardTransitionLock(actor.tenantId, id, async () => {
      await this.store.transactStandard(actor.tenantId, (state) => {
        const { row, control } = installation(state, id);
        cas(row, expectedControlVersion);
        if (row.observedState === 'tombstoned') fail('conflict', 'Installation revoked');
        if (
          control.phase !== 'idle' ||
          row.observedState === 'active' ||
          control.acquisitions.some((value) => !value.released)
        )
          fail('operation_pending', 'Release existing resources before enabling');
        row.controlVersion++;
        row.desiredState = 'enabled';
        row.observedState = 'installed_disabled';
        row.lastError = null;
        row.updatedAt = this.now().toISOString();
        control.phase = 'activating';
        control.operation = 'enable';
        control.operationId = operationId;
        control.acquisitions = revision(state, row.packageId).components.map((component) => ({
          key: `${id}:${row.controlVersion}:${component.id}`,
          componentId: component.id,
          packageId: row.packageId,
          controlVersion: row.controlVersion,
          resourceId: null,
          released: false
        }));
        this.audit(state, actor, 'enable_requested', row, { operationId });
      });
      return this.finishEnable(actor, id, operationId);
    });
  }
  private async finishEnable(
    actor: StandardActor,
    id: string,
    operationId: string
  ): Promise<PluginInstallationRecord> {
    try {
      const snapshot = await this.inspect(actor, id);
      for (const acquisition of snapshot.control.acquisitions) {
        await this.authorize(actor, 'enable', {
          installationId: id,
          componentId: acquisition.componentId
        });
        const rev = await this.store.transactStandard(actor.tenantId, (state) => {
          const { row, control } = installation(state, id);
          if (
            control.operationId !== operationId ||
            control.phase !== 'activating' ||
            row.desiredState !== 'enabled'
          )
            fail('cas_conflict', 'Activation superseded');
          return revision(state, acquisition.packageId);
        });
        await this.checkAssets(actor, rev.assets);
        const ctx = this.context(actor, id, acquisition, rev);
        const owner = this.owner(ctx.component.kind);
        const receipt = await ownerOperation(owner, 'activation_failed', () => owner.acquire(ctx));
        if (receipt.acquisitionKey !== acquisition.key || !receipt.resourceId)
          fail('activation_failed', 'Invalid owner receipt');
        await this.store.transactStandard(actor.tenantId, (state) => {
          const { control } = installation(state, id);
          if (control.operationId !== operationId || control.phase !== 'activating')
            fail(
              'cas_conflict',
              'Activation superseded; releasing operation owns the durable acquisition key'
            );
          control.acquisitions.find((row) => row.key === acquisition.key)!.resourceId =
            receipt.resourceId;
        });
      }
      await this.checkAssets(actor, snapshot.revision.assets);
      await this.authorize(actor, 'enable', { installationId: id });
      return await this.store.transactStandard(actor.tenantId, (state) => {
        const { row, control } = installation(state, id);
        if (
          control.operationId !== operationId ||
          control.phase !== 'activating' ||
          control.acquisitions.some((value) => !value.resourceId || value.released)
        )
          fail('cas_conflict', 'Activation superseded');
        control.phase = 'idle';
        control.operation = null;
        control.operationId = null;
        row.observedState = 'active';
        row.activatedAt = this.now().toISOString();
        row.updatedAt = this.now().toISOString();
        this.audit(state, actor, 'enabled', row);
        return row;
      });
    } catch (error) {
      await this.store
        .transactStandard(actor.tenantId, (state) => {
          const { row, control } = installation(state, id);
          if (control.operationId === operationId) {
            control.phase = 'activation_failed';
            row.observedState = 'failed';
            row.lastError =
              error instanceof StandardPluginError
                ? (error.reason ?? error.code)
                : 'activation_failed';
            this.audit(state, actor, 'activation_failed', row, { reason: row.lastError });
          }
        })
        .catch(() => {});
      throw error;
    }
  }
  async disable(
    actor: StandardActor,
    id: string,
    expected: number,
    reason: string | null = null
  ): Promise<PluginInstallationRecord> {
    return this.release(actor, id, expected, 'disable', null, reason);
  }
  async revoke(
    actor: StandardActor,
    id: string,
    expected: number,
    reason: string
  ): Promise<PluginInstallationRecord> {
    return this.release(actor, id, expected, 'revoke', null, reason);
  }
  async upgrade(
    actor: StandardActor,
    id: string,
    expected: number,
    targetPackageId: string
  ): Promise<PluginInstallationRecord> {
    return this.release(actor, id, expected, 'upgrade', targetPackageId);
  }
  private async release(
    actor: StandardActor,
    id: string,
    expected: number,
    operation: 'disable' | 'revoke' | 'upgrade',
    targetPackageId: string | null = null,
    reason: string | null = null
  ): Promise<PluginInstallationRecord> {
    await this.authorize(actor, operation, { installationId: id });
    if (targetPackageId) {
      const rev = await this.store.transactStandard(actor.tenantId, (state) =>
        revision(state, targetPackageId)
      );
      await this.checkAssets(actor, rev.assets);
    }
    await this.authorize(actor, operation, {
      installationId: id,
      ...(targetPackageId ? { targetPackageId } : {})
    });
    const operationId = newEntityId();
    await this.store.transactStandard(actor.tenantId, (state) => {
      const { row, control } = installation(state, id);
      cas(row, expected);
      if (row.observedState === 'tombstoned') fail('conflict', 'Installation revoked');
      if (control.phase === 'releasing' || control.phase === 'release_failed')
        fail('operation_pending', 'Recover the pending release first');
      if (
        targetPackageId &&
        revision(state, targetPackageId).packageKey !== revision(state, row.packageId).packageKey
      )
        fail('conflict', 'Upgrade must preserve package identity');
      row.controlVersion++;
      row.desiredState = operation === 'revoke' ? 'uninstalled' : 'disabled';
      row.observedState = 'releasing';
      row.updatedAt = this.now().toISOString();
      control.phase = 'releasing';
      control.operation = operation;
      control.operationId = operationId;
      control.targetPackageId = targetPackageId;
      control.reason = reason;
      this.audit(state, actor, `${operation}_requested`, row, {
        operationId,
        targetPackageId,
        reason
      });
    });
    return this.finishRelease(actor, id, operationId);
  }
  private async finishRelease(
    actor: StandardActor,
    id: string,
    operationId: string
  ): Promise<PluginInstallationRecord> {
    try {
      return await this.store.withStandardTransitionLock(actor.tenantId, id, () =>
        this.finishReleaseLocked(actor, id, operationId, false)
      );
    } catch (error) {
      if (
        error instanceof StandardPluginError &&
        error.code === 'operation_pending' &&
        error.message === 'Transition is owned by another process'
      )
        return this.store.transactStandard(actor.tenantId, (state) => {
          const { row, control } = installation(state, id);
          if (control.operationId !== operationId) fail('cas_conflict', 'Release superseded');
          return row;
        });
      throw error;
    }
  }
  private async finishReleaseLocked(
    actor: StandardActor,
    id: string,
    operationId: string,
    trustedCleanup: boolean
  ): Promise<PluginInstallationRecord> {
    try {
      const snapshot = trustedCleanup
        ? await this.store.transactStandard(actor.tenantId, (state) => {
            const { row, control } = installation(state, id);
            return { installation: row, control, revision: revision(state, row.packageId) };
          })
        : await this.inspect(actor, id);
      // A second process may have completed the operation while waiting for the lock.
      if (snapshot.control.phase === 'idle' && snapshot.control.operationId === null)
        return snapshot.installation;
      if (snapshot.control.operationId !== operationId) fail('cas_conflict', 'Release superseded');
      const pending = [];
      for (const acquisition of snapshot.control.acquisitions.filter((row) => !row.released)) {
        if (!trustedCleanup)
          await this.authorize(
            actor,
            snapshot.control.operation as 'disable' | 'revoke' | 'upgrade',
            { installationId: id }
          );
        const rev = await this.store.transactStandard(actor.tenantId, (state) =>
          revision(state, acquisition.packageId)
        );
        const ctx = this.context(actor, id, acquisition, rev);
        pending.push({ acquisition, ctx, owner: this.owner(ctx.component.kind) });
      }
      // A pinned Skill can keep an entire package in use. Ask every owner
      // before releasing the first component, so a later drain refusal does
      // not strand an earlier component of that same package.
      for (const item of pending)
        await ownerOperation(item.owner, 'release_failed', async () =>
          item.owner.prepareRelease?.(item.ctx)
        );
      for (const { acquisition, ctx, owner } of pending) {
        // Release does not need available bytes; revoked/deleted assets must not prevent cleanup.
        await ownerOperation(owner, 'release_failed', () => owner.release(ctx));
        await this.store.transactStandard(actor.tenantId, (state) => {
          const { control } = installation(state, id);
          if (control.operationId !== operationId) fail('cas_conflict', 'Release superseded');
          control.acquisitions.find((row) => row.key === acquisition.key)!.released = true;
        });
      }
      if (!trustedCleanup)
        await this.authorize(
          actor,
          snapshot.control.operation as 'disable' | 'revoke' | 'upgrade',
          {
            installationId: id
          }
        );
      if (snapshot.control.targetPackageId) {
        const rev = await this.store.transactStandard(actor.tenantId, (state) =>
          revision(state, snapshot.control.targetPackageId!)
        );
        await this.checkAssets(actor, rev.assets);
      }
      if (!trustedCleanup)
        await this.authorize(
          actor,
          snapshot.control.operation as 'disable' | 'revoke' | 'upgrade',
          {
            installationId: id,
            ...(snapshot.control.targetPackageId
              ? { targetPackageId: snapshot.control.targetPackageId }
              : {})
          }
        );
      return await this.store.transactStandard(actor.tenantId, (state) => {
        const { row, control } = installation(state, id);
        if (
          control.operationId !== operationId ||
          control.acquisitions.some((value) => !value.released)
        )
          fail('cas_conflict', 'Release not confirmed');
        if (control.operation === 'upgrade') row.packageId = control.targetPackageId!;
        if (control.operation === 'revoke') {
          row.observedState = 'tombstoned';
          row.revokedAt = this.now().toISOString();
          row.revokeReason = control.reason;
        } else row.observedState = 'installed_disabled';
        row.activatedAt = null;
        row.lastError = null;
        row.updatedAt = this.now().toISOString();
        this.audit(state, actor, `${control.operation}_completed`, row);
        control.phase = 'idle';
        control.operation = null;
        control.operationId = null;
        control.targetPackageId = null;
        return row;
      });
    } catch (error) {
      if (error instanceof StandardResourceDrainPending) {
        // The owner still serves sealed work. Keep the durable release target
        // and let recovery retry after the remaining work reaches a terminal state.
        return this.store.transactStandard(actor.tenantId, (state) => {
          const { row, control } = installation(state, id);
          if (control.operationId !== operationId) fail('cas_conflict', 'Release superseded');
          control.phase = 'releasing';
          row.observedState = 'releasing';
          row.lastError = null;
          row.updatedAt = this.now().toISOString();
          if (
            !state.audits.some(
              (audit) =>
                audit.installationId === id &&
                audit.action === 'release_draining' &&
                audit.detail.controlVersion === row.controlVersion
            )
          )
            this.audit(state, actor, 'release_draining', row, { operationId });
          return row;
        });
      }
      await this.store
        .transactStandard(actor.tenantId, (state) => {
          const { row, control } = installation(state, id);
          if (control.operationId === operationId) {
            control.phase = 'release_failed';
            row.observedState = 'failed';
            row.lastError =
              error instanceof StandardPluginError
                ? (error.reason ?? error.code)
                : 'release_failed';
            this.audit(state, actor, 'release_failed', row, { reason: row.lastError });
          }
        })
        .catch(() => {});
      throw error;
    }
  }
  async recover(
    actor: StandardActor,
    id: string,
    expected: number
  ): Promise<PluginInstallationRecord> {
    await this.authorize(actor, 'recover', { installationId: id });
    const current = await this.inspect(actor, id);
    cas(current.installation, expected);
    // Failed activation is cleaned up, never blindly re-enabled after a crash or lost authority.
    if (current.control.phase === 'activating' || current.control.phase === 'activation_failed')
      return this.disable(actor, id, expected);
    if (current.control.phase === 'releasing' || current.control.phase === 'release_failed')
      return this.finishRelease(actor, id, current.control.operationId!);
    return current.installation;
  }
  /** Internal recovery only: clean interrupted activation or finish a durable release. */
  async reconcileTransitions(limit = 50): Promise<{
    completed: number;
    draining: number;
    failed: { tenantId: string; installationId: string; message: string }[];
  }> {
    const result = {
      completed: 0,
      draining: 0,
      failed: [] as { tenantId: string; installationId: string; message: string }[]
    };
    const targets = await this.store.pendingStandardTransitions(
      limit,
      this.standardTransitionCursor ?? undefined
    );
    for (const target of targets) {
      this.standardTransitionCursor = target;
      try {
        const row = await this.store.withStandardTransitionLock(
          target.tenantId,
          target.installationId,
          async () => {
            const pending = await this.store.transactStandard(target.tenantId, (state) => {
              const { row, control } = installation(state, target.installationId);
              if (!control.operationId || !control.operation) return null;
              const initiatingAction =
                control.phase === 'activating' || control.phase === 'activation_failed'
                  ? 'enable_requested'
                  : control.phase === 'releasing'
                    ? `${control.operation}_requested`
                    : null;
              if (!initiatingAction) return null;
              const requested = state.audits.findLast(
                (audit) =>
                  audit.installationId === row.id &&
                  (audit.action === initiatingAction ||
                    (control.phase === 'releasing' &&
                      audit.action === 'activation_cleanup_requested')) &&
                  audit.detail.controlVersion === row.controlVersion &&
                  (audit.detail.operationId === undefined ||
                    audit.detail.operationId === control.operationId)
              );
              if (!requested)
                return fail('operation_pending', 'Transition has no initiating audit');
              // Older API processes did not hold this lock during activation.
              // Their in-flight work cannot be distinguished from a crash here.
              if (
                (control.phase === 'activating' || control.phase === 'activation_failed') &&
                requested.detail.operationId !== control.operationId
              )
                return null;
              const actor: StandardActor = {
                tenantId: target.tenantId,
                subjectId: requested.actorId,
                subjectKind: requested.actorKind
              };
              if (control.phase === 'activating' || control.phase === 'activation_failed') {
                const failedOperationId = control.operationId;
                const operationId = newEntityId();
                row.controlVersion++;
                row.desiredState = 'disabled';
                row.observedState = 'releasing';
                row.lastError = null;
                row.updatedAt = this.now().toISOString();
                control.phase = 'releasing';
                control.operation = 'disable';
                control.operationId = operationId;
                control.targetPackageId = null;
                control.reason = 'Interrupted activation cleanup';
                this.audit(state, actor, 'activation_cleanup_requested', row, {
                  operationId,
                  failedOperationId,
                  initiatedBy: 'system'
                });
                return { actor, operationId };
              }
              return { actor, operationId: control.operationId };
            });
            if (!pending) return null;
            return this.finishReleaseLocked(
              pending.actor,
              target.installationId,
              pending.operationId,
              true
            );
          }
        );
        if (!row) continue;
        if (row.observedState === 'releasing') result.draining++;
        else result.completed++;
      } catch (error) {
        if (
          error instanceof StandardPluginError &&
          error.code === 'operation_pending' &&
          error.message === 'Transition is owned by another process'
        )
          continue;
        result.failed.push({
          ...target,
          message: error instanceof Error ? error.message : 'unknown release failure'
        });
      }
    }
    return result;
  }
  /** Consumer fence: call immediately before each invocation, not merely once at activation. */
  async authorizeComponent(
    actor: StandardActor,
    id: string,
    componentId: string,
    expected: number,
    digest: string
  ): Promise<StandardResourceContext> {
    await this.authorize(actor, 'invoke', { installationId: id, componentId });
    const read = () =>
      this.store.transactStandard(actor.tenantId, (state) => {
        const { row, control } = installation(state, id);
        cas(row, expected);
        const rev = revision(state, row.packageId);
        if (
          row.desiredState !== 'enabled' ||
          row.observedState !== 'active' ||
          control.phase !== 'idle' ||
          rev.digest !== digest
        )
          fail('conflict', 'Component is not executable at this revision');
        const acquisition =
          control.acquisitions.find(
            (value) => value.componentId === componentId && !value.released && value.resourceId
          ) ?? fail('not_found', 'Active component not found');
        return this.context(actor, id, acquisition, rev);
      });
    const context = await read();
    await this.checkAssets(actor, context.assets);
    await this.authorize(actor, 'invoke', { installationId: id, componentId });
    return read();
  }
}
