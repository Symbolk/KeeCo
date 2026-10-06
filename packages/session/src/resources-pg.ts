import type { Pool } from 'pg';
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

/**
 * US09 PG twin of the resource/surface/delivery stores (0167). Plain row
 * mapping over the session-owned relation tables; bytes never land here —
 * (resource_id, version_ref) reference the artifacts/document authorities.
 */

interface ResourceLinkRow {
  id: string;
  session_id: string;
  relation: SessionResourceRelation;
  resource_id: string;
  version_ref: string;
  source_ref: string;
  audience: SessionResourceLink['audience'];
  source_input_seq: string | number | null;
  answering_input_seq: string | number | null;
  linked_at: Date;
  unlinked_at: Date | null;
}

const toLink = (row: ResourceLinkRow): SessionResourceLink => ({
  linkId: row.id,
  sessionId: row.session_id,
  relation: row.relation,
  resourceId: row.resource_id,
  versionRef: row.version_ref,
  sourceRef: row.source_ref,
  audience: row.audience,
  ...(row.source_input_seq != null ? { sourceInputSeq: Number(row.source_input_seq) } : {}),
  ...(row.answering_input_seq != null
    ? { answeringInputSeq: Number(row.answering_input_seq) }
    : {}),
  linkedAt: row.linked_at.toISOString(),
  unlinkedAt: row.unlinked_at === null ? null : row.unlinked_at.toISOString()
});

interface SurfaceRow {
  surface_id: string;
  session_id: string;
  schema_version: number;
  renderer_key: string;
  data_revision: number;
  components: SessionSurface['components'];
  source_call_id: string | null;
  source_input_seq: string | number | null;
  answering_input_seq: string | number | null;
  audience: SessionSurface['audience'];
  actions: SessionSurface['actions'];
}

const toSurface = (row: SurfaceRow): SessionSurface => ({
  surfaceId: row.surface_id,
  sessionId: row.session_id,
  schemaVersion: row.schema_version,
  rendererKey: row.renderer_key,
  dataRevision: Number(row.data_revision),
  components: row.components,
  ...(row.source_call_id !== null ? { sourceCallId: row.source_call_id } : {}),
  ...(row.source_input_seq != null ? { sourceInputSeq: Number(row.source_input_seq) } : {}),
  ...(row.answering_input_seq != null
    ? { answeringInputSeq: Number(row.answering_input_seq) }
    : {}),
  audience: row.audience ?? 'members',
  actions: row.actions
});

interface ManifestRow {
  tenant_id: string;
  source_input_seq: string | number | null;
  answering_input_seq: string | number | null;
  approved_by: string | null;
  id: string;
  session_id: string;
  items: DeliveryManifest['items'];
  targets: DeliveryManifest['targets'];
  status: DeliveryManifest['status'];
  receipts: DeliveryManifest['receipts'];
  executing_targets: string[];
}

interface ActionIntentRow {
  action_token: string;
  tenant_id: string;
  session_id: string;
  surface_id: string;
  action_key: string;
  draft_params: Record<string, unknown> | null;
  base_data_revision: string | number;
  executed_at: Date;
}
const toActionIntent = (row: ActionIntentRow): SurfaceActionClaim => ({
  actionToken: row.action_token,
  tenantId: row.tenant_id,
  sessionId: row.session_id,
  surfaceId: row.surface_id,
  actionKey: row.action_key,
  draftParams: row.draft_params ?? {},
  baseDataRevision: Number(row.base_data_revision),
  now: row.executed_at
});

const toManifest = (row: ManifestRow): DeliveryManifest => ({
  sourceInputSeq: row.source_input_seq == null ? null : Number(row.source_input_seq),
  answeringInputSeq: row.answering_input_seq == null ? null : Number(row.answering_input_seq),
  manifestId: row.id,
  approvedBy: row.approved_by,
  sessionId: row.session_id,
  items: row.items,
  targets: row.targets,
  status: row.status,
  receipts: row.receipts
});

export class PgSessionResourceStore
  implements SessionResourceStore, SessionSurfaceStore, SessionDeliveryStore
{
  constructor(private readonly pool: Pool) {}

  // ---- resource links -----------------------------------------------------------------

  async insertLink(
    scope: SessionTenantScope,
    input: ResourceLinkInput & { sessionId: string; linkId: string; now: Date }
  ): Promise<{ outcome: 'linked' | 'duplicate'; link: SessionResourceLink }> {
    const inserted = await this.pool.query<ResourceLinkRow>(
      `INSERT INTO session_resource_links
         (id, tenant_id, session_id, relation, resource_id, version_ref, source_ref, audience, linked_at, source_input_seq, answering_input_seq)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (session_id, relation, resource_id, version_ref, source_ref) DO NOTHING
       RETURNING *`,
      [
        input.linkId,
        scope.tenantId,
        input.sessionId,
        input.relation,
        input.resourceId,
        input.versionRef,
        input.sourceRef,
        input.audience,
        input.now,
        input.sourceInputSeq ?? null,
        input.answeringInputSeq ?? null
      ]
    );
    if ((inserted.rowCount ?? 0) === 1) {
      return { outcome: 'linked', link: toLink(inserted.rows[0]!) };
    }
    const existing = await this.pool.query<ResourceLinkRow>(
      `SELECT * FROM session_resource_links
        WHERE session_id = $1 AND relation = $2 AND resource_id = $3
          AND version_ref = $4 AND source_ref = $5 AND tenant_id = $6`,
      [
        input.sessionId,
        input.relation,
        input.resourceId,
        input.versionRef,
        input.sourceRef,
        scope.tenantId
      ]
    );
    return { outcome: 'duplicate', link: toLink(existing.rows[0]!) };
  }

  async unlinkLink(
    scope: SessionTenantScope,
    sessionId: string,
    linkId: string,
    now: Date
  ): Promise<SessionResourceLink | null> {
    const updated = await this.pool.query<ResourceLinkRow>(
      `UPDATE session_resource_links SET unlinked_at = $3
        WHERE id = $1 AND session_id = $2 AND tenant_id = $4 AND unlinked_at IS NULL RETURNING *`,
      [linkId, sessionId, now, scope.tenantId]
    );
    return (updated.rowCount ?? 0) === 1 ? toLink(updated.rows[0]!) : null;
  }

  async listLinks(
    scope: SessionTenantScope,
    sessionId: string,
    filter?: { relation?: SessionResourceRelation; activeOnly?: boolean }
  ): Promise<SessionResourceLink[]> {
    const result = await this.pool.query<ResourceLinkRow>(
      `SELECT * FROM session_resource_links WHERE session_id = $1 AND tenant_id = $4
         AND ($2::text IS NULL OR relation = $2)
         AND (NOT $3::bool OR unlinked_at IS NULL)
       ORDER BY linked_at, id`,
      [sessionId, filter?.relation ?? null, filter?.activeOnly ?? false, scope.tenantId]
    );
    return result.rows.map(toLink);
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
    await this.pool.query(
      `INSERT INTO artifact_validations
         (tenant_id, session_id, resource_id, version_ref, state, validated_against, failure, validated_by, validated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
       ON CONFLICT (session_id, resource_id, version_ref) DO UPDATE
         SET state = EXCLUDED.state, validated_against = EXCLUDED.validated_against,
             failure = EXCLUDED.failure, validated_by = EXCLUDED.validated_by,
             validated_at = EXCLUDED.validated_at`,
      [
        input.tenantId,
        input.sessionId,
        input.resourceId,
        input.versionRef,
        input.state,
        JSON.stringify(input.validatedAgainst),
        input.failure ?? null,
        input.validatedBy,
        input.now
      ]
    );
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
    const result = await this.pool.query<{
      state: 'unverified' | 'verified' | 'stale' | 'failed';
      validated_against: ValidationSnapshotEntry[];
    }>(
      `SELECT state, validated_against FROM artifact_validations
        WHERE session_id = $1 AND resource_id = $2 AND version_ref = $3 AND tenant_id = $4`,
      [sessionId, resourceId, versionRef, scope.tenantId]
    );
    const row = result.rows[0];
    return row ? { state: row.state, validatedAgainst: row.validated_against ?? [] } : null;
  }

  async staleDependents(
    scope: SessionTenantScope,
    sessionId: string,
    toContentRef: string,
    now: Date
  ): Promise<number> {
    const updated = await this.pool.query(
      `UPDATE artifact_validations SET state = 'stale', validated_at = $3
        WHERE session_id = $1 AND tenant_id = $4 AND state = 'verified'
          AND validated_against @> $2::jsonb`,
      [sessionId, JSON.stringify([{ toContentRef }]), now, scope.tenantId]
    );
    return updated.rowCount ?? 0;
  }

  // ---- surfaces -------------------------------------------------------------------------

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
    const inserted = await this.pool.query<SurfaceRow>(
      `INSERT INTO session_surfaces
         (surface_id, tenant_id, session_id, schema_version, renderer_key, data_revision,
          components, source_call_id, actions, created_at, updated_at, source_input_seq, audience, answering_input_seq)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb, $10, $10, $11, $12, $13)
       ON CONFLICT (surface_id) DO NOTHING RETURNING *`,
      [
        row.surfaceId,
        row.tenantId,
        row.sessionId,
        row.schemaVersion,
        row.rendererKey,
        row.dataRevision,
        JSON.stringify(row.components),
        row.sourceCallId ?? null,
        JSON.stringify(row.actions),
        row.now,
        row.sourceInputSeq ?? null,
        row.audience ?? 'members',
        row.answeringInputSeq ?? null
      ]
    );
    if ((inserted.rowCount ?? 0) === 1) return toSurface(inserted.rows[0]!);
    const existing = await this.pool.query<SurfaceRow>(
      'SELECT * FROM session_surfaces WHERE surface_id = $1 AND tenant_id = $2',
      [row.surfaceId, row.tenantId]
    );
    return toSurface(existing.rows[0]!);
  }

  async getSurface(scope: SessionTenantScope, surfaceId: string): Promise<SessionSurface | null> {
    const result = await this.pool.query<SurfaceRow>(
      'SELECT * FROM session_surfaces WHERE surface_id = $1 AND tenant_id = $2',
      [surfaceId, scope.tenantId]
    );
    return result.rows[0] ? toSurface(result.rows[0]) : null;
  }

  async bumpRevision(
    scope: SessionTenantScope,
    surfaceId: string,
    now: Date
  ): Promise<SessionSurface | null> {
    const updated = await this.pool.query<SurfaceRow>(
      `UPDATE session_surfaces SET data_revision = data_revision + 1, updated_at = $3
        WHERE surface_id = $1 AND tenant_id = $2 RETURNING *`,
      [surfaceId, scope.tenantId, now]
    );
    return (updated.rowCount ?? 0) === 1 ? toSurface(updated.rows[0]!) : null;
  }

  async claimAction(
    input: import('./surfaces.js').SurfaceActionClaim
  ): Promise<'claimed' | 'conflict' | 'rejected'> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const surface = await client.query<{ data_revision: number }>(
        'SELECT data_revision FROM session_surfaces WHERE surface_id=$1 AND tenant_id=$2 AND session_id=$3 FOR UPDATE',
        [input.surfaceId, input.tenantId, input.sessionId]
      );
      if (!surface.rows[0]) {
        await client.query('ROLLBACK');
        return 'rejected';
      }
      const prior = await client.query<{ same: boolean; outcome: string; local_execution: boolean }>(
        `SELECT (tenant_id=$2 AND surface_id=$3 AND action_key=$4 AND draft_params=$5::jsonb) AS same, outcome,
                keeco_owns_execution(execution_scope) AS local_execution
         FROM surface_action_executions WHERE action_token=$1`,
        [
          input.actionToken,
          input.tenantId,
          input.surfaceId,
          input.actionKey,
          JSON.stringify(input.draftParams)
        ]
      );
      if (prior.rows[0]) {
        await client.query('COMMIT');
        return prior.rows[0].local_execution && prior.rows[0].same && prior.rows[0].outcome === 'pending' ? 'claimed' : 'rejected';
      }
      // bigint arrives from pg as a STRING — compare numerically or every
      // first action conflicts ("0" !== 0) and no claim ever succeeds.
      if (Number(surface.rows[0].data_revision) !== input.baseDataRevision) {
        await client.query('ROLLBACK');
        return 'conflict';
      }
      await client.query(
        `INSERT INTO surface_action_executions
        (action_token,tenant_id,session_id,surface_id,action_key,draft_params,base_data_revision,outcome,executed_at)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,'pending',$8)`,
        [
          input.actionToken,
          input.tenantId,
          input.sessionId,
          input.surfaceId,
          input.actionKey,
          JSON.stringify(input.draftParams),
          input.baseDataRevision,
          input.now
        ]
      );
      await client.query(
        'UPDATE session_surfaces SET data_revision=data_revision+1, updated_at=$3 WHERE surface_id=$1 AND tenant_id=$2',
        [input.surfaceId, input.tenantId, input.now]
      );
      await client.query('COMMIT');
      return 'claimed';
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async getActionIntent(
    scope: SessionTenantScope,
    actionToken: string
  ): Promise<SurfaceActionClaim | null> {
    const result = await this.pool.query<ActionIntentRow>(
      'SELECT * FROM surface_action_executions WHERE action_token=$1 AND tenant_id=$2',
      [actionToken, scope.tenantId]
    );
    return result.rows[0]?.draft_params ? toActionIntent(result.rows[0]) : null;
  }

  async claimPendingActions(now: Date, limit: number): Promise<SurfaceActionClaim[]> {
    const result = await this.pool.query<ActionIntentRow>(
      `WITH batch AS (SELECT action_token FROM surface_action_executions
         WHERE keeco_owns_execution(execution_scope) AND (outcome='pending' OR projected_at IS NULL) AND draft_params IS NOT NULL
           AND executed_at<=$2 ORDER BY executed_at,action_token
         LIMIT $3 FOR UPDATE SKIP LOCKED)
       UPDATE surface_action_executions e SET executed_at=$1 FROM batch
       WHERE e.action_token=batch.action_token RETURNING e.*`,
      [now, new Date(now.getTime() - 30_000), Math.max(1, Math.min(100, limit))]
    );
    return result.rows.filter((row) => row.draft_params !== null).map(toActionIntent);
  }

  async markActionProjected(
    scope: SessionTenantScope,
    actionToken: string,
    now: Date
  ): Promise<void> {
    await this.pool.query(
      `UPDATE surface_action_executions SET projected_at=$3
      WHERE action_token=$1 AND tenant_id=$2 AND outcome<>'pending'`,
      [actionToken, scope.tenantId, now]
    );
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
    const inserted = await this.pool.query(
      `INSERT INTO surface_action_executions
         (action_token, tenant_id, session_id, surface_id, action_key, draft_params,
          base_data_revision, outcome, input_ref, executed_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)
       ON CONFLICT (action_token) DO UPDATE SET outcome=EXCLUDED.outcome,
         input_ref=EXCLUDED.input_ref, executed_at=EXCLUDED.executed_at
       WHERE surface_action_executions.tenant_id=EXCLUDED.tenant_id AND surface_action_executions.outcome='pending' `,
      [
        row.actionToken,
        row.tenantId,
        row.sessionId,
        row.surfaceId,
        row.actionKey,
        row.draftParams === null ? null : JSON.stringify(row.draftParams),
        row.baseDataRevision,
        row.outcome,
        row.inputRef ?? null,
        row.now
      ]
    );
    return (inserted.rowCount ?? 0) === 1 ? 'inserted' : 'exists';
  }

  async getExecution(
    scope: SessionTenantScope,
    actionToken: string
  ): Promise<{ outcome: SurfaceActionResult['outcome']; inputRef?: string } | null> {
    const result = await this.pool.query<{
      outcome: SurfaceActionResult['outcome'];
      input_ref: string | null;
    }>(
      "SELECT outcome, input_ref FROM surface_action_executions WHERE action_token = $1 AND tenant_id = $2 AND outcome <> 'pending'",
      [actionToken, scope.tenantId]
    );
    const row = result.rows[0];
    return row
      ? { outcome: row.outcome, ...(row.input_ref !== null ? { inputRef: row.input_ref } : {}) }
      : null;
  }

  // ---- delivery ---------------------------------------------------------------------------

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
    await this.pool.query(
      `INSERT INTO session_delivery_manifests
         (id, tenant_id, session_id, items, targets, status, receipts, created_at, updated_at,source_input_seq,answering_input_seq)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, 'draft', '[]'::jsonb, $6, $6,$7,$8)
       ON CONFLICT (id) DO NOTHING`,
      [
        row.manifestId,
        row.tenantId,
        row.sessionId,
        JSON.stringify(row.items),
        JSON.stringify(row.targets),
        row.now,
        row.sourceInputSeq ?? null,
        row.answeringInputSeq ?? null
      ]
    );
    const existing = await this.pool.query<ManifestRow>(
      'SELECT * FROM session_delivery_manifests WHERE id = $1 AND tenant_id = $2',
      [row.manifestId, row.tenantId]
    );
    const saved = existing.rows[0];
    if (
      !saved ||
      saved.session_id !== row.sessionId ||
      canonicalActionParams(saved.items) !== canonicalActionParams(row.items) ||
      canonicalActionParams(saved.targets) !== canonicalActionParams(row.targets)
    )
      throw new Error('manifest_identity_conflict');
    return toManifest(saved);
  }

  async pendingTargets(
    limit: number
  ): Promise<Array<{ tenantId: string; manifestId: string; targetId: string }>> {
    const result = await this.pool.query<{ tenant_id: string; id: string; target_id: string }>(
      `SELECT m.tenant_id,m.id,t.target_id
      FROM session_delivery_manifests m CROSS JOIN LATERAL unnest(m.executing_targets) t(target_id)
      WHERE keeco_owns_execution(m.execution_scope) AND m.status IN ('executing','partial','completed','failed') AND
        (NOT EXISTS (SELECT 1 FROM jsonb_array_elements(m.receipts) r WHERE r->>'targetId'=t.target_id)
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(m.receipts) r WHERE r->>'targetId'=t.target_id AND r->>'outcome'='unknown')
         OR NOT EXISTS (SELECT 1 FROM session_events e JOIN LATERAL jsonb_array_elements(m.receipts) r ON true
           WHERE e.session_id=m.session_id AND r->>'targetId'=t.target_id
           AND e.source_event_id='delivery:'||m.id||':receipt:'||t.target_id||':'||(r->>'outcome')))
      ORDER BY m.updated_at,m.id,t.target_id LIMIT $1`,
      [Math.max(1, Math.min(100, limit))]
    );
    return result.rows.map((row) => ({
      tenantId: row.tenant_id,
      manifestId: row.id,
      targetId: row.target_id
    }));
  }

  async canExecuteManifest(scope: SessionTenantScope, manifestId: string): Promise<boolean> {
    const result = await this.pool.query(
      'SELECT 1 FROM session_delivery_manifests WHERE id=$1 AND tenant_id=$2 AND keeco_owns_execution(execution_scope)',
      [manifestId, scope.tenantId]
    );
    return result.rowCount === 1;
  }

  async getManifest(
    scope: SessionTenantScope,
    manifestId: string
  ): Promise<DeliveryManifest | null> {
    const result = await this.pool.query<ManifestRow>(
      'SELECT * FROM session_delivery_manifests WHERE id = $1 AND tenant_id = $2',
      [manifestId, scope.tenantId]
    );
    return result.rows[0] ? toManifest(result.rows[0]) : null;
  }

  async setApproval(input: {
    scope: SessionTenantScope;
    manifestId: string;
    approvedBy: string;
    now: Date;
  }): Promise<DeliveryManifest | null> {
    const updated = await this.pool.query<ManifestRow>(
      `UPDATE session_delivery_manifests SET status = 'approved', approved_by = $3, updated_at = $4
        WHERE id = $1 AND tenant_id = $2 AND status IN ('draft', 'pending_approval')
       RETURNING *`,
      [input.manifestId, input.scope.tenantId, input.approvedBy, input.now]
    );
    return (updated.rowCount ?? 0) === 1 ? toManifest(updated.rows[0]!) : null;
  }

  async claimTarget(input: {
    scope: SessionTenantScope;
    manifestId: string;
    targetId: string;
  }): Promise<boolean> {
    const updated = await this.pool.query(
      `UPDATE session_delivery_manifests
         SET executing_targets = array_append(executing_targets, $3), status = 'executing', updated_at = now()
        WHERE id = $1 AND tenant_id = $2 AND keeco_owns_execution(execution_scope) AND NOT ($3 = ANY(executing_targets))`,
      [input.manifestId, input.scope.tenantId, input.targetId]
    );
    return (updated.rowCount ?? 0) === 1;
  }

  async appendReceipt(input: {
    scope: SessionTenantScope;
    manifestId: string;
    receipt: DeliveryManifest['receipts'][number];
    now: Date;
  }): Promise<DeliveryManifest> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query<ManifestRow>(
        'SELECT * FROM session_delivery_manifests WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [input.manifestId, input.scope.tenantId]
      );
      const row = current.rows[0]!;
      const prior = row.receipts.find((receipt) => receipt.targetId === input.receipt.targetId);
      if (prior && (prior.outcome !== 'unknown' || input.receipt.outcome === 'unknown')) {
        await client.query('COMMIT');
        return toManifest(row);
      }
      const receipts = [
        ...row.receipts.filter((r) => r.targetId !== input.receipt.targetId),
        input.receipt
      ];
      const terminal = receipts.length >= row.targets.length;
      const anyFailed = receipts.some((r) => r.outcome === 'failed');
      const anyUnknown = receipts.some((r) => r.outcome === 'unknown');
      const status: DeliveryManifest['status'] = !terminal
        ? 'executing'
        : anyFailed
          ? 'failed'
          : anyUnknown
            ? 'partial'
            : 'completed';
      const updated = await client.query<ManifestRow>(
        `UPDATE session_delivery_manifests SET receipts = $3::jsonb, status = $4, updated_at = $5
          WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [input.manifestId, input.scope.tenantId, JSON.stringify(receipts), status, input.now]
      );
      await client.query('COMMIT');
      return toManifest(updated.rows[0]!);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
