import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import type { SessionSurface, SurfaceActionResult } from '@keeco/contracts';
import type { SessionTenantScope } from '@keeco/session';
import { type GenuiStore, type SurfaceActionClaim } from './surfaces.js';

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

export class PgGenuiStore implements GenuiStore {
  constructor(private readonly pool: Pool) {}
  async surfaceIdFor(
    scope: SessionTenantScope,
    sessionId: string,
    sourceCallId: string
  ): Promise<string> {
    const existing = await this.pool.query<{ surface_id: string }>(
      'SELECT surface_id FROM session_surfaces WHERE tenant_id=$1 AND session_id=$2 AND source_call_id=$3 ORDER BY created_at,surface_id LIMIT 1',
      [scope.tenantId, sessionId, sourceCallId]
    );
    if (existing.rows[0]) return existing.rows[0].surface_id;
    const result = await this.pool.query<{ surface_id: string }>(
      'INSERT INTO genui_surface_identities(tenant_id,session_id,source_call_id,surface_id) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,session_id,source_call_id) DO UPDATE SET source_call_id=excluded.source_call_id RETURNING surface_id',
      [scope.tenantId, sessionId, sourceCallId, newEntityId()]
    );
    return result.rows[0]!.surface_id;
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

  async claimAction(input: SurfaceActionClaim): Promise<'claimed' | 'conflict' | 'rejected'> {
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
      const prior = await client.query<{
        same: boolean;
        outcome: string;
        local_execution: boolean;
      }>(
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
        return prior.rows[0].local_execution &&
          prior.rows[0].same &&
          prior.rows[0].outcome === 'pending'
          ? 'claimed'
          : 'rejected';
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
}
