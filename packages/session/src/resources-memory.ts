import type {
  DeliveryManifest,
  SessionResourceLink,
  SessionResourceRelation,
  SessionSurface,
  SurfaceActionResult
} from '@keeco/contracts';
import type { SessionTenantScope } from './ports.js';
import type {
  ResourceLinkInput,
  SessionResourceStore,
  ValidationSnapshotEntry
} from './resources.js';
import {
  canonicalActionParams,
  type SessionSurfaceStore,
  type SurfaceActionClaim
} from './surfaces.js';
import type { SessionDeliveryStore } from './delivery.js';

/** US09 single-node twin of the resource/surface/delivery stores. */
export class InMemorySessionResourceStore
  implements SessionResourceStore, SessionSurfaceStore, SessionDeliveryStore
{
  private readonly links = new Map<string, SessionResourceLink & { tenantId: string }>();
  private readonly validations = new Map<
    string,
    {
      tenantId: string;
      state: 'unverified' | 'verified' | 'stale' | 'failed';
      validatedAgainst: ValidationSnapshotEntry[];
      validatedBy: string;
      at: string;
    }
  >();
  private readonly surfaces = new Map<string, SessionSurface & { tenantId: string }>();
  private readonly executions = new Map<
    string,
    {
      tenantId: string;
      outcome: SurfaceActionResult['outcome'] | 'pending';
      inputRef?: string;
      fingerprint?: string;
      intent?: SurfaceActionClaim;
      projectedAt?: Date;
    }
  >();
  private readonly manifests = new Map<
    string,
    DeliveryManifest & { tenantId: string; executing: string[] }
  >();

  async insertLink(
    scope: SessionTenantScope,
    input: ResourceLinkInput & { sessionId: string; linkId: string; now: Date }
  ): Promise<{ outcome: 'linked' | 'duplicate'; link: SessionResourceLink }> {
    const existing = [...this.links.values()].find(
      (l) =>
        l.tenantId === scope.tenantId &&
        l.sessionId === input.sessionId &&
        l.relation === input.relation &&
        l.resourceId === input.resourceId &&
        l.versionRef === input.versionRef &&
        l.sourceRef === input.sourceRef
    );
    if (existing) return { outcome: 'duplicate', link: this.projectLink(existing) };
    const link: SessionResourceLink = {
      linkId: input.linkId,
      sessionId: input.sessionId,
      relation: input.relation,
      resourceId: input.resourceId,
      versionRef: input.versionRef,
      sourceRef: input.sourceRef,
      audience: input.audience,
      ...(input.sourceInputSeq !== undefined ? { sourceInputSeq: input.sourceInputSeq } : {}),
      ...(input.answeringInputSeq !== undefined
        ? { answeringInputSeq: input.answeringInputSeq }
        : {}),
      linkedAt: input.now.toISOString(),
      unlinkedAt: null
    };
    this.links.set(link.linkId, { ...link, tenantId: scope.tenantId });
    return { outcome: 'linked', link: { ...link } };
  }

  async unlinkLink(
    scope: SessionTenantScope,
    sessionId: string,
    linkId: string,
    now: Date
  ): Promise<SessionResourceLink | null> {
    const link = this.links.get(linkId);
    if (
      !link ||
      link.tenantId !== scope.tenantId ||
      link.sessionId !== sessionId ||
      link.unlinkedAt !== null
    )
      return null;
    link.unlinkedAt = now.toISOString();
    return this.projectLink(link);
  }

  async listLinks(
    scope: SessionTenantScope,
    sessionId: string,
    filter?: { relation?: SessionResourceRelation; activeOnly?: boolean }
  ): Promise<SessionResourceLink[]> {
    return [...this.links.values()]
      .filter(
        (l) =>
          l.tenantId === scope.tenantId &&
          l.sessionId === sessionId &&
          (filter?.relation === undefined || l.relation === filter.relation) &&
          (!filter?.activeOnly || l.unlinkedAt === null)
      )
      .map((l) => this.projectLink(l));
  }

  private projectLink(row: SessionResourceLink & { tenantId: string }): SessionResourceLink {
    const { tenantId: _tenantId, ...link } = row;
    return structuredClone(link);
  }

  private validationKey(sessionId: string, resourceId: string, versionRef: string): string {
    return `${sessionId}:${resourceId}:${versionRef}`;
  }

  async upsertValidation(input: {
    tenantId: string;
    sessionId: string;
    resourceId: string;
    versionRef: string;
    state: 'unverified' | 'verified' | 'stale' | 'failed';
    validatedAgainst: readonly ValidationSnapshotEntry[];
    failure?: string;
    validatedBy: string;
    now: Date;
  }): Promise<void> {
    this.validations.set(this.validationKey(input.sessionId, input.resourceId, input.versionRef), {
      tenantId: input.tenantId,
      state: input.state,
      validatedAgainst: [...input.validatedAgainst],
      validatedBy: input.validatedBy,
      at: input.now.toISOString()
    });
  }

  async getValidation(
    scope: SessionTenantScope,
    sessionId: string,
    resourceId: string,
    versionRef: string
  ): Promise<{
    state: 'unverified' | 'verified' | 'stale' | 'failed';
    validatedAgainst: readonly ValidationSnapshotEntry[];
  } | null> {
    const row = this.validations.get(this.validationKey(sessionId, resourceId, versionRef));
    return row?.tenantId === scope.tenantId
      ? { state: row.state, validatedAgainst: structuredClone(row.validatedAgainst) }
      : null;
  }

  async staleDependents(
    scope: SessionTenantScope,
    sessionId: string,
    toContentRef: string,
    now: Date
  ): Promise<number> {
    let count = 0;
    for (const [key, row] of this.validations) {
      if (!key.startsWith(`${sessionId}:`)) continue;
      if (row.tenantId !== scope.tenantId || row.state !== 'verified') continue;
      if (row.validatedAgainst.some((entry) => entry.toContentRef === toContentRef)) {
        row.state = 'stale';
        row.at = now.toISOString();
        count++;
      }
    }
    return count;
  }

  async insertSurface(row: {
    surfaceId: string;
    tenantId: string;
    sessionId: string;
    schemaVersion: number;
    rendererKey: string;
    dataRevision: number;
    components: SessionSurface['components'];
    sourceCallId?: string;
    sourceInputSeq?: number;
    answeringInputSeq?: number;
    audience?: SessionSurface['audience'];
    actions: SessionSurface['actions'];
    now: Date;
  }): Promise<SessionSurface> {
    const existing = this.surfaces.get(row.surfaceId);
    if (existing) {
      if (existing.tenantId !== row.tenantId || existing.sessionId !== row.sessionId)
        throw new Error('surface_identity_conflict');
      return this.project(existing);
    }
    const surface = {
      surfaceId: row.surfaceId,
      tenantId: row.tenantId,
      sessionId: row.sessionId,
      schemaVersion: row.schemaVersion,
      rendererKey: row.rendererKey,
      dataRevision: row.dataRevision,
      components: row.components,
      ...(row.sourceCallId !== undefined ? { sourceCallId: row.sourceCallId } : {}),
      ...(row.sourceInputSeq !== undefined ? { sourceInputSeq: row.sourceInputSeq } : {}),
      ...(row.answeringInputSeq !== undefined ? { answeringInputSeq: row.answeringInputSeq } : {}),
      audience: row.audience ?? 'members',
      actions: row.actions
    } satisfies SessionSurface & { tenantId: string };
    this.surfaces.set(row.surfaceId, surface);
    return this.project(surface);
  }

  private project(row: SessionSurface & { tenantId: string }): SessionSurface {
    const { tenantId: _tenantId, ...surface } = row;
    return structuredClone(surface);
  }

  async getSurface(scope: SessionTenantScope, surfaceId: string): Promise<SessionSurface | null> {
    const row = this.surfaces.get(surfaceId);
    return row && row.tenantId === scope.tenantId ? this.project(row) : null;
  }

  async bumpRevision(
    scope: SessionTenantScope,
    surfaceId: string,
    _now: Date
  ): Promise<SessionSurface | null> {
    const row = this.surfaces.get(surfaceId);
    if (!row || row.tenantId !== scope.tenantId) return null;
    row.dataRevision += 1;
    return this.project(row);
  }

  async claimAction(
    input: import('./surfaces.js').SurfaceActionClaim
  ): Promise<'claimed' | 'conflict' | 'rejected'> {
    const surface = this.surfaces.get(input.surfaceId);
    if (!surface || surface.tenantId !== input.tenantId || surface.sessionId !== input.sessionId)
      return 'rejected';
    const fingerprint = canonicalActionParams([
      input.tenantId,
      input.surfaceId,
      input.actionKey,
      input.draftParams
    ]);
    const previous = this.executions.get(input.actionToken);
    if (previous)
      return previous.outcome === 'pending' && previous.fingerprint === fingerprint
        ? 'claimed'
        : 'rejected';
    if (surface.dataRevision !== input.baseDataRevision) return 'conflict';
    this.executions.set(input.actionToken, {
      tenantId: input.tenantId,
      outcome: 'pending',
      fingerprint,
      intent: structuredClone(input)
    });
    surface.dataRevision += 1;
    return 'claimed';
  }

  async getActionIntent(
    scope: SessionTenantScope,
    token: string
  ): Promise<SurfaceActionClaim | null> {
    const row = this.executions.get(token);
    return row?.tenantId === scope.tenantId && row.intent ? structuredClone(row.intent) : null;
  }

  async claimPendingActions(now: Date, limit: number): Promise<SurfaceActionClaim[]> {
    const pending = [...this.executions.values()]
      .filter(
        (row) =>
          (row.outcome === 'pending' || !row.projectedAt) &&
          row.intent &&
          row.intent.now.getTime() <= now.getTime() - 30_000
      )
      .sort((a, b) => a.intent!.now.getTime() - b.intent!.now.getTime())
      .slice(0, Math.max(1, Math.min(100, limit)));
    return pending.map((row) => {
      row.intent!.now = new Date(now);
      return structuredClone(row.intent!);
    });
  }

  async markActionProjected(scope: SessionTenantScope, token: string, now: Date): Promise<void> {
    const row = this.executions.get(token);
    if (row?.tenantId === scope.tenantId && row.outcome !== 'pending')
      row.projectedAt = new Date(now);
  }

  async recordExecution(row: {
    actionToken: string;
    tenantId: string;
    sessionId: string;
    surfaceId: string;
    actionKey: string;
    draftParams: Record<string, unknown> | null;
    baseDataRevision: number;
    outcome: SurfaceActionResult['outcome'];
    inputRef?: string;
    now: Date;
  }): Promise<'inserted' | 'exists'> {
    const previous = this.executions.get(row.actionToken);
    if (previous && (previous.tenantId !== row.tenantId || previous.outcome !== 'pending'))
      return 'exists';
    this.executions.set(row.actionToken, {
      ...previous,
      tenantId: row.tenantId,
      outcome: row.outcome,
      ...(row.inputRef !== undefined ? { inputRef: row.inputRef } : {})
    });
    return 'inserted';
  }

  async getExecution(
    scope: SessionTenantScope,
    actionToken: string
  ): Promise<{ outcome: SurfaceActionResult['outcome']; inputRef?: string } | null> {
    const row = this.executions.get(actionToken);
    if (!row || row.tenantId !== scope.tenantId || row.outcome === 'pending') return null;
    return {
      outcome: row.outcome,
      ...(row.inputRef !== undefined ? { inputRef: row.inputRef } : {})
    };
  }

  async insertManifest(row: {
    manifestId: string;
    tenantId: string;
    sessionId: string;
    items: DeliveryManifest['items'];
    targets: DeliveryManifest['targets'];
    sourceInputSeq?: number | null;
    answeringInputSeq?: number | null;
    now: Date;
  }): Promise<DeliveryManifest> {
    const existing = this.manifests.get(row.manifestId);
    if (existing) {
      if (
        existing.tenantId !== row.tenantId ||
        existing.sessionId !== row.sessionId ||
        canonicalActionParams(existing.items) !== canonicalActionParams(row.items) ||
        canonicalActionParams(existing.targets) !== canonicalActionParams(row.targets)
      )
        throw new Error('manifest_identity_conflict');
      return this.projectManifest(existing);
    }
    const manifest = {
      manifestId: row.manifestId,
      tenantId: row.tenantId,
      sessionId: row.sessionId,
      sourceInputSeq: row.sourceInputSeq ?? null,
      answeringInputSeq: row.answeringInputSeq ?? null,
      items: row.items,
      targets: row.targets,
      status: 'draft' as const,
      receipts: [],
      executing: []
    };
    this.manifests.set(row.manifestId, manifest);
    return this.projectManifest(manifest);
  }

  private projectManifest(
    row: DeliveryManifest & { tenantId: string; executing: string[] }
  ): DeliveryManifest {
    const { tenantId: _t, executing: _e, ...manifest } = row;
    return structuredClone(manifest);
  }

  async pendingTargets(
    limit: number
  ): Promise<Array<{ tenantId: string; manifestId: string; targetId: string }>> {
    return [...this.manifests.values()]
      .flatMap((manifest) =>
        manifest.executing.map((targetId) => ({
          tenantId: manifest.tenantId,
          manifestId: manifest.manifestId,
          targetId
        }))
      )
      .slice(0, Math.max(1, Math.min(100, limit)));
  }

  async getManifest(
    scope: SessionTenantScope,
    manifestId: string
  ): Promise<DeliveryManifest | null> {
    const row = this.manifests.get(manifestId);
    return row && row.tenantId === scope.tenantId ? this.projectManifest(row) : null;
  }

  async setApproval(input: {
    scope: SessionTenantScope;
    manifestId: string;
    approvedBy: string;
    now: Date;
  }): Promise<DeliveryManifest | null> {
    const row = this.manifests.get(input.manifestId);
    if (!row || row.tenantId !== input.scope.tenantId) return null;
    if (row.status !== 'draft' && row.status !== 'pending_approval') return null;
    row.status = 'approved';
    row.approvedBy = input.approvedBy;
    return this.projectManifest(row);
  }

  async claimTarget(input: {
    scope: SessionTenantScope;
    manifestId: string;
    targetId: string;
  }): Promise<boolean> {
    const row = this.manifests.get(input.manifestId);
    if (!row || row.tenantId !== input.scope.tenantId) return false;
    if (row.executing.includes(input.targetId)) return false;
    row.executing.push(input.targetId);
    row.status = 'executing';
    return true;
  }

  async appendReceipt(input: {
    scope: SessionTenantScope;
    manifestId: string;
    receipt: DeliveryManifest['receipts'][number];
    now: Date;
  }): Promise<DeliveryManifest> {
    const row = this.manifests.get(input.manifestId)!;
    if (!row || row.tenantId !== input.scope.tenantId) throw new Error('manifest_not_found');
    const prior = row.receipts.find((receipt) => receipt.targetId === input.receipt.targetId);
    if (prior && (prior.outcome !== 'unknown' || input.receipt.outcome === 'unknown'))
      return this.projectManifest(row);
    row.receipts = [
      ...row.receipts.filter((r) => r.targetId !== input.receipt.targetId),
      input.receipt
    ];
    const terminal = row.receipts.length >= row.targets.length;
    const anyFailed = row.receipts.some((r) => r.outcome === 'failed');
    const anyUnknown = row.receipts.some((r) => r.outcome === 'unknown');
    row.status = !terminal
      ? 'executing'
      : anyFailed
        ? 'failed'
        : anyUnknown
          ? 'partial'
          : 'completed';
    return this.projectManifest(row);
  }
}
