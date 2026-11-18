import type { PluginOwner } from '@keeco/contracts';
import { sha256Hex, sha256BytesHex } from '@keeco/contracts/sha256';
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
import type { StandardComponent } from './standard-types.js';
import {
  standardInstallationInScope,
  StandardPluginError,
  StandardResourceDrainPending
} from './standard-types.js';

const hash = (bytes: Uint8Array | string): string =>
  `sha256:${typeof bytes === 'string' ? sha256Hex(bytes) : sha256BytesHex(bytes)}`;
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
function codeDecision(state: StandardState, rev: Pick<StandardRevision, 'packageId' | 'digest'>) {
  return state.audits.findLast(
    (audit) =>
      ['code_approved', 'code_revoked'].includes(audit.action) &&
      audit.detail.packageId === rev.packageId &&
      audit.detail.digest === rev.digest
  )?.action;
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
  owners?: Partial<Record<StandardComponent['kind'], StandardResourceOwner>>;
  now?: () => Date;
}
type StandardInstallInput = {
  packageId: string;
  idempotencyKey: string;
  scopeKind?: PluginScopeKind;
  scopeId?: string | null;
};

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
  /** Trust is a digest-bound operator decision, independent of import/install/enable. */
  async setCodeApproval(
    actor: StandardActor,
    packageId: string,
    digest: string,
    approved: boolean
  ): Promise<void> {
    await this.authorize(actor, 'trust', { packageId });
    const affected = await this.store.transactStandard(actor.tenantId, (state) => {
      const rev = revision(state, packageId);
      if (rev.digest !== digest) fail('conflict', 'Package changed since code review');
      this.audit(state, actor, approved ? 'code_approved' : 'code_revoked', undefined, {
        packageId,
        digest
      });
      return state.installations
        .filter(
          (row) =>
            row.packageId === packageId &&
            ['active', 'partially_active', 'activating'].includes(row.observedState)
        )
        .map((row) => ({ id: row.id, version: row.controlVersion }));
    });
    if (!approved) for (const row of affected) await this.disable(actor, row.id, row.version);
  }
  async codeApproved(
    context: Pick<StandardResourceContext, 'actor' | 'packageId' | 'revisionDigest'>
  ): Promise<boolean> {
    return this.store.transactStandard(context.actor.tenantId, (state) => {
      return (
        codeDecision(state, { packageId: context.packageId, digest: context.revisionDigest }) ===
        'code_approved'
      );
    });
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
  /** Revalidate exact persisted asset receipts, including optimized consumer projections. */
  async checkAssets(actor: StandardActor, assets: StandardAssetRecord[]): Promise<void> {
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
  /** A private archive must go back to its authenticated owner’s catalog. */
  async isCatalogOwner(actor: StandardActor, expected: PluginOwner): Promise<boolean> {
    const owner = await this.store.ownerOf(actor.tenantId);
    return owner.kind === expected.kind && owner.id === expected.id;
  }

  /** Supply must be produced by the imports parser/reader adapter, never request-body descriptors. */
  async importPackage(
    actor: StandardActor,
    supplied: StandardPackageSupply,
    idempotencyKey: string,
    expectedHeadDigest: string | null = null,
    expectedOwner?: PluginOwner
  ): Promise<StandardRevision> {
    // Copy before the first await: a caller cannot mutate uploaded bytes/descriptors mid-import.
    const supply = structuredClone(supplied);
    this.validateSupply(supply);
    if (!idempotencyKey || idempotencyKey.length > 200)
      fail('invalid_package', 'Invalid idempotency key');
    await this.authorize(actor, 'import', { packageKey: supply.packageKey });
    const owner = await this.store.ownerOf(actor.tenantId);
    if (expectedOwner && (owner.kind !== expectedOwner.kind || owner.id !== expectedOwner.id))
      fail('unauthorized', 'Personal catalog is required for this import');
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
            owner,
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
            owner,
            id: packageId,
            tenantId: actor.tenantId,
            sourceNamespace: supply.format,
            packageKey: supply.packageKey,
            version: `content:${supply.digest}`,
            digest: supply.digest,
            kind: supply.format,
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
    if (
      !supply.packageKey ||
      !['bundle', 'agent-plugins'].includes(supply.format) ||
      supply.files.length > 4096 ||
      supply.directories.length > 4096
    )
      fail('invalid_package', 'Invalid package inventory');
    let total = 0;
    const paths = new Set<string>();
    for (const file of supply.files) {
      total += file.content.byteLength;
      if (
        !pathOk(file.path) ||
        paths.has(file.path) ||
        file.content.byteLength > 8 * 1024 * 1024 ||
        hash(file.content) !== file.digest ||
        file.mediaType.length > 200
      )
        fail('invalid_package', 'Invalid package bytes');
      paths.add(file.path);
    }
    if (
      total > 64 * 1024 * 1024 ||
      !paths.has(supply.format === 'bundle' ? 'package.json' : 'plugin.json')
    )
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
        ![
          'agent-skill',
          'mcp-server',
          'trusted-service',
          'session-command',
          'client-module',
          'bundle-host'
        ].includes(component.kind) ||
        component.assetPaths.some((path) => !paths.has(path))
      )
        fail('invalid_package', 'Invalid component mapping');
      ids.add(component.id);
    }
  }
  async install(
    actor: StandardActor,
    input: StandardInstallInput
  ): Promise<PluginInstallationRecord> {
    return (await this.installWithRevision(actor, input)).installation;
  }
  async installWithRevision(actor: StandardActor, input: StandardInstallInput) {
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
    const record = await this.store.transactStandard(actor.tenantId, (state) => {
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
        owner: target.owner,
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
    return { installation: record, revision: target };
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
  /** Catalog documentation is bound to a declared skill component, not an arbitrary artifact ID. */
  async skillDocumentAsset(actor: StandardActor, packageId: string, componentId: string) {
    const target = { packageId, componentId };
    await this.authorize(actor, 'read', target);
    const { packageKey, asset } = await this.store.transactStandard(actor.tenantId, (state) => {
      const release = revision(state, packageId);
      const skill = release.components.find(
        (c) => c.kind === 'agent-skill' && c.id === componentId
      );
      const path = skill && `skills/${skill.name}/SKILL.md`;
      const asset =
        path && skill.assetPaths.includes(path) && release.assets.find((a) => a.path === path);
      if (!asset) return fail('not_found', 'Skill document not found');
      return { packageKey: release.packageKey, asset: structuredClone(asset) };
    });
    await this.authorize(actor, 'read', { ...target, packageKey });
    return asset;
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
  /** Return only packages the caller can update to a revision exposed by the catalog. */
  async updatablePackages(actor: StandardActor, builtinDigests: ReadonlyMap<string, string>) {
    await this.authorize(actor, 'read');
    const candidates = await this.store.transactStandard(actor.tenantId, (state) => {
      const heads = new Map<string, StandardRevision>();
      for (const revision of state.revisions) {
        const shipped = builtinDigests.get(revision.packageKey);
        if (shipped && revision.digest !== shipped) continue;
        if (revision.sequence > (heads.get(revision.packageKey)?.sequence ?? 0))
          heads.set(revision.packageKey, revision);
      }
      const revisions = new Map(state.revisions.map((rev) => [rev.packageId, rev]));
      return state.installations.flatMap((row) => {
        const current = revisions.get(row.packageId);
        const head = current && heads.get(current.packageKey);
        if (
          !current ||
          !head ||
          head.sequence <= current.sequence ||
          row.observedState === 'tombstoned'
        )
          return [];
        return [
          {
            packageKey: current.packageKey,
            installationId: row.id,
            scopeKind: row.scopeKind,
            scopeId: row.scopeId,
            targetPackageId: head.packageId
          }
        ];
      });
    });
    const packages = new Set<string>();
    for (const target of candidates) {
      if (
        !packages.has(target.packageKey) &&
        (await this.options.authority.authorize(actor, 'read', target)) &&
        (await this.options.authority.authorize(actor, 'upgrade', target))
      )
        packages.add(target.packageKey);
    }
    return [...packages].sort();
  }
  async listInstallations(
    actor: StandardActor,
    componentKind?: StandardComponent['kind']
  ): Promise<
    {
      installation: PluginInstallationRecord;
      control: StandardControl;
      revision: StandardRevision;
      codeApproved: boolean;
    }[]
  > {
    await this.authorize(actor, 'read');
    const rows = await this.store.transactStandard(actor.tenantId, (state) =>
      state.installations.flatMap((row) => {
        const installed = revision(state, row.packageId);
        if (
          componentKind &&
          !installed.components.some((component) => component.kind === componentKind)
        )
          return [];
        const control =
          state.controls.find((value) => value.installationId === row.id) ??
          fail('not_found', 'Standard control not found');
        return [
          structuredClone({
            installation: row,
            control,
            revision: installed,
            codeApproved: codeDecision(state, installed) === 'code_approved'
          })
        ];
      })
    );
    const visible = [];
    for (const row of rows)
      if (
        await this.options.authority.authorize(actor, 'read', {
          installationId: row.installation.id,
          scopeKind: row.installation.scopeKind,
          scopeId: row.installation.scopeId
        })
      )
        visible.push(row);
    return visible;
  }
  private owner(kind: StandardComponent['kind']): StandardResourceOwner {
    return (
      this.options.owners?.[kind] ??
      fail('owner_unavailable', `External ${kind} owner is not configured`)
    );
  }
  /** The exclusive personal host calls this before serving requests. It restores process resources
   * with the initiating actor's current authority and the already approved immutable revision. */
  async restoreProcessResources(kinds: readonly StandardComponent['kind'][]) {
    const result = { restored: 0, failed: 0 };
    let after: { tenantId: string; installationId: string } | undefined;
    for (;;) {
      const targets = await this.store.activeStandardInstallations(100, after);
      if (!targets.length) return result;
      for (const target of targets) {
        after = target;
        await this.store.withStandardTransitionLock(
          target.tenantId,
          target.installationId,
          async () => {
            const snapshot = await this.store.transactStandard(target.tenantId, (state) => {
              const { row, control } = installation(state, target.installationId);
              if (control.phase !== 'idle' || row.desiredState !== 'enabled') return null;
              const audit =
                state.audits.findLast(
                  (entry) => entry.installationId === row.id && entry.action === 'enable_requested'
                ) ?? fail('conflict', 'Enabled installation has no initiating actor');
              return {
                row,
                control,
                revision: revision(state, row.packageId),
                actor: {
                  tenantId: target.tenantId,
                  subjectId: audit.actorId,
                  subjectKind: audit.actorKind
                }
              };
            });
            if (!snapshot) return;
            for (const acquisition of snapshot.control.acquisitions.filter(
              (row) => !row.released
            )) {
              const ctx = this.context(
                snapshot.actor,
                target.installationId,
                acquisition,
                snapshot.revision
              );
              if (!kinds.includes(ctx.component.kind)) continue;
              const owner = this.owner(ctx.component.kind);
              let receipt: { resourceId: string; acquisitionKey: string } | undefined;
              let failure: StandardAcquisition['failure'];
              try {
                await this.authorize(snapshot.actor, 'enable', {
                  installationId: target.installationId,
                  componentId: ctx.component.id
                });
                await this.checkAssets(snapshot.actor, ctx.assets);
                receipt = await owner.acquire(ctx);
                if (!receipt.resourceId || receipt.acquisitionKey !== acquisition.key)
                  throw new Error('Invalid restoration receipt');
                await this.authorize(snapshot.actor, 'enable', {
                  installationId: target.installationId,
                  componentId: ctx.component.id
                });
              } catch (cause) {
                // A failed release keeps its receipt and blocks startup: no orphan can be reported as stopped.
                await owner.release(ctx);
                failure =
                  cause instanceof StandardPluginError && cause.code === 'unauthorized'
                    ? 'permission_denied'
                    : 'host_unavailable';
              }
              await this.store.transactStandard(target.tenantId, (state) => {
                const { row, control } = installation(state, target.installationId);
                cas(row, snapshot.row.controlVersion);
                const current = control.acquisitions.find(
                  (entry) => entry.key === acquisition.key
                )!;
                if (failure) {
                  current.released = true;
                  current.failure = failure;
                  result.failed++;
                } else {
                  current.resourceId = receipt!.resourceId;
                  result.restored++;
                }
                const failures = control.acquisitions.filter((entry) => entry.failure).length;
                row.observedState = failures
                  ? failures === control.acquisitions.length
                    ? 'failed'
                    : 'partially_active'
                  : 'active';
                row.lastError = failures ? 'component_failed' : null;
                this.audit(
                  state,
                  snapshot.actor,
                  failure ? 'component_restore_failed' : 'component_restored',
                  row,
                  {
                    componentId: current.componentId,
                    ...(failure
                      ? { reason: failure }
                      : {
                          resourceId: current.resourceId,
                          packageDigest: snapshot.revision.digest
                        })
                  }
                );
              });
            }
          }
        );
      }
    }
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
    expectedControlVersion: number,
    approvedDigest?: string
  ): Promise<PluginInstallationRecord> {
    await this.authorize(actor, 'enable', { installationId: id });
    const snapshot = await this.inspect(actor, id);
    cas(snapshot.installation, expectedControlVersion);
    if (approvedDigest !== undefined) {
      if (snapshot.revision.digest !== approvedDigest)
        fail('conflict', 'Package changed since enable was requested');
      await this.authorize(actor, 'trust', { packageId: snapshot.installation.packageId });
    }
    await this.checkAssets(
      actor,
      snapshot.revision.assets.filter((asset) =>
        ['plugin.json', 'package.json'].includes(asset.path)
      )
    );
    // An unavailable owner affects its contributions, not other independent components.
    if (
      snapshot.revision.components.length &&
      snapshot.revision.components.every((component) => !this.options.owners?.[component.kind])
    )
      this.owner(snapshot.revision.components[0]!.kind);
    await this.authorize(actor, 'enable', { installationId: id });
    const operationId = newEntityId();
    return this.store.withStandardTransitionLock(actor.tenantId, id, async () => {
      await this.store.transactStandard(actor.tenantId, (state) => {
        const { row, control } = installation(state, id);
        cas(row, expectedControlVersion);
        if (row.observedState === 'tombstoned') fail('conflict', 'Installation revoked');
        if (
          control.phase !== 'idle' ||
          ['active', 'partially_active'].includes(row.observedState) ||
          control.acquisitions.some((value) => !value.released)
        )
          fail('operation_pending', 'Release existing resources before enabling');
        if (approvedDigest !== undefined) {
          const rev = revision(state, row.packageId);
          if (rev.digest !== approvedDigest)
            fail('conflict', 'Package changed since enable was requested');
          this.audit(state, actor, 'code_approved', undefined, {
            packageId: row.packageId,
            digest: approvedDigest
          });
        }
        this.beginActivation(state, actor, row, control, operationId);
      });
      return this.finishEnable(actor, id, operationId);
    });
  }
  private beginActivation(
    state: StandardState,
    actor: StandardActor,
    row: StandardState['installations'][number],
    control: StandardControl,
    operationId: string
  ) {
    row.controlVersion++;
    row.desiredState = 'enabled';
    row.observedState = 'activating';
    row.lastError = null;
    row.updatedAt = this.now().toISOString();
    control.phase = 'activating';
    control.operation = 'enable';
    control.operationId = operationId;
    control.acquisitions = revision(state, row.packageId).components.map((component) => ({
      key: `${row.id}:${row.controlVersion}:${component.id}`,
      componentId: component.id,
      packageId: row.packageId,
      controlVersion: row.controlVersion,
      resourceId: null,
      released: false
    }));
    this.audit(state, actor, 'enable_requested', row, { operationId });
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
        const ctx = this.context(actor, id, acquisition, rev);
        const owner = this.options.owners?.[ctx.component.kind];
        let receipt: { resourceId: string; acquisitionKey: string } | undefined;
        let failure: StandardAcquisition['failure'];
        try {
          await this.checkAssets(actor, ctx.assets);
          if (!owner) fail('owner_unavailable', 'Component owner is not configured');
          receipt = await ownerOperation(owner!, 'activation_failed', () => owner!.acquire(ctx));
          await this.checkAssets(actor, ctx.assets);
          if (receipt.acquisitionKey !== acquisition.key || !receipt.resourceId)
            fail('activation_failed', 'Invalid owner receipt');
        } catch (error) {
          // CAS and authority failures affect the operation as a whole. Resource
          // failures can be isolated only after fencing a possibly late acquire.
          if (
            error instanceof StandardPluginError &&
            ['cas_conflict', 'unauthorized'].includes(error.code)
          )
            throw error;
          if (owner) await ownerOperation(owner, 'release_failed', () => owner.release(ctx));
          failure =
            error instanceof StandardPluginError
              ? (error.reason ??
                (error.code === 'owner_unavailable' ? 'host_unavailable' : 'component_failed'))
              : 'component_failed';
        }
        await this.store.transactStandard(actor.tenantId, (state) => {
          const { row, control } = installation(state, id);
          if (control.operationId !== operationId || control.phase !== 'activating')
            fail(
              'cas_conflict',
              'Activation superseded; releasing operation owns the durable acquisition key'
            );
          const current = control.acquisitions.find((row) => row.key === acquisition.key)!;
          if (failure) {
            current.failure = failure;
            current.released = true;
            this.audit(state, actor, 'component_failed', row, {
              componentId: current.componentId,
              reason: failure
            });
          } else {
            current.resourceId = receipt!.resourceId;
            this.audit(state, actor, 'component_acquired', row, {
              componentId: current.componentId,
              resourceId: current.resourceId,
              packageDigest: snapshot.revision.digest
            });
          }
        });
      }
      await this.checkAssets(
        actor,
        snapshot.revision.assets.filter((asset) =>
          ['plugin.json', 'package.json'].includes(asset.path)
        )
      );
      await this.authorize(actor, 'enable', { installationId: id });
      return await this.store.transactStandard(actor.tenantId, (state) => {
        const { row, control } = installation(state, id);
        if (
          control.operationId !== operationId ||
          control.phase !== 'activating' ||
          control.acquisitions.some((value) =>
            value.failure ? !value.released : !value.resourceId || value.released
          )
        )
          fail('cas_conflict', 'Activation superseded');
        control.phase = 'idle';
        control.operation = null;
        control.operationId = null;
        const failures = control.acquisitions.filter((value) => value.failure);
        row.observedState = failures.length
          ? failures.length === control.acquisitions.length
            ? 'failed'
            : 'partially_active'
          : 'active';
        row.lastError = failures.length ? 'component_failed' : null;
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
  /** Desktop startup supplies the exact shipped digest. Imported packages use the manual upgrade path. */
  async synchronizeHostRevision(
    actor: StandardActor,
    id: string,
    expected: number,
    target: Pick<StandardRevision, 'packageId' | 'digest'>
  ) {
    return this.release(actor, id, expected, 'upgrade', target.packageId, null, target.digest);
  }
  private async release(
    actor: StandardActor,
    id: string,
    expected: number,
    operation: 'disable' | 'revoke' | 'upgrade',
    targetPackageId: string | null = null,
    reason: string | null = null,
    shippedDigest?: string
  ): Promise<PluginInstallationRecord> {
    await this.authorize(actor, operation, { installationId: id });
    if (targetPackageId) {
      const rev = await this.store.transactStandard(actor.tenantId, (state) =>
        revision(state, targetPackageId)
      );
      if (shippedDigest !== undefined) {
        if (rev.digest !== shippedDigest) fail('conflict', 'Shipped bundle digest changed');
        await this.authorize(actor, 'trust', { packageId: targetPackageId });
      }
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
      const keepEnabled =
        shippedDigest !== undefined &&
        row.desiredState === 'enabled' &&
        codeDecision(state, revision(state, row.packageId)) === 'code_approved';
      if (keepEnabled) {
        const target = revision(state, targetPackageId!);
        if (!codeDecision(state, target)) {
          this.audit(state, actor, 'code_approved', undefined, {
            packageId: target.packageId,
            digest: target.digest
          });
        }
      }
      row.controlVersion++;
      row.desiredState =
        operation === 'revoke' ? 'uninstalled' : keepEnabled ? 'enabled' : 'disabled';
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
      const activationId = newEntityId();
      const updated = await this.store.transactStandard(actor.tenantId, (state) => {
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
        if (row.desiredState === 'enabled') {
          if (codeDecision(state, revision(state, row.packageId)) === 'code_approved') {
            this.beginActivation(state, actor, row, control, activationId);
          } else {
            row.desiredState = 'disabled';
          }
        }
        return row;
      });
      return updated.observedState === 'activating'
        ? this.finishEnable(actor, id, activationId)
        : updated;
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
    if (current.installation.observedState === 'failed') return this.disable(actor, id, expected);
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
          !['active', 'partially_active'].includes(row.observedState) ||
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

  /** Resolve a skill owner receipt from trusted storage even when Session holds only its revision ID. */
  async authorizeSkillRevision(actor: StandardActor, workspaceId: string, revisionId: string) {
    const receipt = await this.store.transactStandard(actor.tenantId, (state) => {
      for (const control of state.controls) {
        const acquisition = control.acquisitions.find(
          (entry) => !entry.released && entry.resourceId === revisionId
        );
        if (!acquisition) continue;
        const { row } = installation(state, control.installationId);
        const rev = revision(state, row.packageId);
        if (
          standardInstallationInScope(row, actor, workspaceId) &&
          acquisition.packageId === rev.packageId &&
          rev.components.some(
            (part) => part.id === acquisition.componentId && part.kind === 'agent-skill'
          )
        )
          return { id: row.id, version: row.controlVersion, digest: rev.digest, acquisition };
      }
      return fail('unauthorized', 'No admitted skill installation in this scope');
    });
    const current = await this.authorizeComponent(
      actor,
      receipt.id,
      receipt.acquisition.componentId,
      receipt.version,
      receipt.digest
    );
    if (current.acquisitionKey !== receipt.acquisition.key)
      fail('conflict', 'The skill installation changed');
    return {
      installationId: receipt.id,
      controlVersion: receipt.version,
      packageDigest: receipt.digest
    };
  }

  async componentBinding(
    actor: StandardActor,
    id: string,
    componentId: string
  ): Promise<import('./standard-types.js').PluginComponentBinding> {
    const snapshot = await this.inspect(actor, id);
    await this.authorizeComponent(
      actor,
      id,
      componentId,
      snapshot.installation.controlVersion,
      snapshot.revision.digest
    );
    const acquisition = snapshot.control.acquisitions.find(
      (row) => row.componentId === componentId && !row.released && row.resourceId
    );
    if (!acquisition?.resourceId) fail('conflict', 'Plugin contribution is unavailable');
    return {
      installationId: id,
      packageId: snapshot.revision.packageId,
      packageKey: snapshot.revision.packageKey,
      packageDigest: snapshot.revision.digest,
      controlVersion: snapshot.installation.controlVersion,
      componentId,
      resourceId: acquisition!.resourceId!
    };
  }
}
