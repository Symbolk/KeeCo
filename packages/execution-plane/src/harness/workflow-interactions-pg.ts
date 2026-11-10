import type { Pool } from 'pg';
import { encodeGraphValue } from '@keeco/agent-runtime/graph';
import type { GraphWaitFacts, GraphWaitState } from './graph-waits.js';
import {
  workflowWaitRecord,
  workflowEffectRecord,
  workflowEffectResolution,
  type WorkflowInteractionStore,
  type WorkflowWaitRecord,
  type WorkflowWaitUpdate,
  type WorkflowEffectRecord,
  type WorkflowEffectResolution
} from './workflow-interaction-store.js';

const effects = `SELECT c.*,r.tenant_id,r.status AS run_status,r.lease_generation,
 (SELECT a.target_id FROM agent_attempts a WHERE a.call_id=c.id ORDER BY a.dispatched_at DESC,a.id DESC LIMIT 1) AS provider_ref,
 x.outcome AS resolved_outcome,v.outcome AS attested_outcome,v.reason AS attested_reason,v.receipt_ref AS attested_receipt,
 v.resolved_by AS attested_by,v.created_at AS attested_at FROM agent_calls c JOIN agent_runs r ON r.id=c.run_id
 LEFT JOIN workflow_effect_resolutions x ON x.call_id=c.id AND x.generation=c.generation AND x.tenant_id=r.tenant_id
 LEFT JOIN workflow_effect_attestations v ON v.call_id=c.id AND v.generation=c.generation AND v.tenant_id=r.tenant_id`;

export class PgWorkflowInteractionStore implements WorkflowInteractionStore {
  constructor(private readonly pool: Pool) {}
  async ensureAndPoll(facts: GraphWaitFacts, now: Date): Promise<GraphWaitState> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const run = (
        await client.query(
          'SELECT status FROM agent_runs WHERE id=$1 AND tenant_id=$2 FOR UPDATE',
          [facts.run_id, facts.tenant_id]
        )
      ).rows[0];
      if (run?.status === 'running')
        await client.query(
          `INSERT INTO workflow_runtime_waits
        (id,tenant_id,run_id,request_key,node_id,node_kind,path_id,kind,not_before,deadline,configuration,input,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$13) ON CONFLICT(run_id,request_key) DO NOTHING`,
          [
            facts.id,
            facts.tenant_id,
            facts.run_id,
            facts.request_key,
            facts.node_id,
            facts.node_kind,
            facts.path_id,
            facts.kind,
            facts.not_before,
            facts.deadline,
            JSON.stringify(facts.configuration),
            encodeGraphValue(facts.input),
            now
          ]
        );
      await client.query(
        `UPDATE workflow_runtime_waits SET status=CASE WHEN $4 <> 'running' THEN 'cancelled'
        WHEN kind='timer' AND not_before<=$3 AND not_before<=deadline THEN 'signalled' ELSE 'timed_out' END,
        version=version+1,updated_at=$3 WHERE run_id=$1 AND tenant_id=$2 AND request_key=$5 AND status='pending'
        AND ($4 <> 'running' OR deadline<=$3 OR (kind='timer' AND not_before<=$3))`,
        [facts.run_id, facts.tenant_id, now, run?.status ?? 'missing', facts.request_key]
      );
      const row = (
        await client.query(
          'SELECT status,payload FROM workflow_runtime_waits WHERE run_id=$1 AND tenant_id=$2 AND request_key=$3',
          [facts.run_id, facts.tenant_id, facts.request_key]
        )
      ).rows[0];
      await client.query('COMMIT');
      return row
        ? { status: row.status, payload: row.payload }
        : { status: 'cancelled', payload: null };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async execution(tenantId: string, executionId: string) {
    const row = (
      await this.pool.query(
        `SELECT r.id FROM workflow_executions e JOIN agent_runs r ON r.id=e.agent_run_id AND r.tenant_id=e.tenant_id WHERE e.tenant_id=$1 AND e.id=$2`,
        [tenantId, executionId]
      )
    ).rows[0];
    return row ? { runId: String(row.id) } : null;
  }
  async wait(tenantId: string, id: string) {
    const row = (
      await this.pool.query(
        `SELECT w.*,r.status AS run_status,
      (SELECT e.id FROM workflow_executions e WHERE e.agent_run_id=w.run_id AND e.tenant_id=w.tenant_id ORDER BY e.id LIMIT 1) AS execution_id
      FROM workflow_runtime_waits w JOIN agent_runs r ON r.id=w.run_id AND r.tenant_id=w.tenant_id WHERE w.tenant_id=$1 AND w.id=$2`,
        [tenantId, id]
      )
    ).rows[0];
    return row ? workflowWaitRecord(row) : null;
  }
  async updateWait(expected: WorkflowWaitRecord, update: WorkflowWaitUpdate, now: Date) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const run = (
        await client.query(
          `SELECT status, ((driver_state->>'generation')::bigint=lease_generation AND EXISTS(
            SELECT 1 FROM jsonb_array_elements(COALESCE(driver_state->'pending','[]'::jsonb)) p WHERE p->>'key'=$3)) AS current_request
          FROM agent_runs WHERE id=$1 AND tenant_id=$2 FOR UPDATE`,
          [expected.run_id, expected.tenant_id, expected.request_key]
        )
      ).rows[0];
      const result =
        run?.status === 'running' && run.current_request === true
          ? await client.query(
              `UPDATE workflow_runtime_waits SET status=$4,payload=$5::jsonb,signal_key=$6,signal_digest=$7,
        decisions=$8::jsonb,decided_by=$9,version=version+1,updated_at=$10
        WHERE id=$1 AND tenant_id=$2 AND version=$3 AND status='pending' AND deadline>$10 AND run_id=$11 RETURNING id`,
              [
                expected.id,
                expected.tenant_id,
                expected.version,
                update.status,
                JSON.stringify(update.payload),
                update.signal_key,
                update.signal_digest,
                JSON.stringify(update.decisions),
                update.decided_by,
                now,
                expected.run_id
              ]
            )
          : null;
      await client.query('COMMIT');
      return result?.rowCount === 1;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async effect(tenantId: string, runId: string, callId: string) {
    const row = (
      await this.pool.query(`${effects} WHERE r.tenant_id=$1 AND c.run_id=$2 AND c.id=$3`, [
        tenantId,
        runId,
        callId
      ])
    ).rows[0];
    return row ? workflowEffectRecord(row) : null;
  }
  async resolution(
    tenantId: string,
    runId: string,
    identity: { key: string } | { callId: string; generation: number },
    evidenceOnly = false
  ) {
    const row = (
      await this.pool.query(
        `SELECT * FROM ${evidenceOnly ? 'workflow_effect_attestations' : 'workflow_effect_resolutions'} WHERE tenant_id=$1 AND run_id=$2 AND ${'key' in identity ? 'resolution_key=$3' : 'call_id=$3 AND generation=$4'}`,
        [
          tenantId,
          runId,
          ...('key' in identity ? [identity.key] : [identity.callId, identity.generation])
        ]
      )
    ).rows[0];
    return row ? workflowEffectResolution(row) : null;
  }
  async insertResolution(
    expected: WorkflowEffectRecord,
    resolution: WorkflowEffectResolution,
    evidenceOnly = false
  ) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const run = (
        await client.query(
          'SELECT status,lease_generation FROM agent_runs WHERE id=$1 AND tenant_id=$2 FOR UPDATE',
          [expected.run_id, expected.tenant_id]
        )
      ).rows[0];
      const call = (
        await client.query(
          `SELECT c.*,(SELECT a.target_id FROM agent_attempts a WHERE a.call_id=c.id ORDER BY a.dispatched_at DESC,a.id DESC LIMIT 1) AS provider_ref FROM agent_calls c WHERE id=$1 AND run_id=$2 AND input=$3::jsonb FOR UPDATE`,
          [expected.id, expected.run_id, JSON.stringify(expected.input)]
        )
      ).rows[0];
      if (
        !call ||
        (evidenceOnly &&
          (
            await client.query(
              'SELECT 1 FROM workflow_effect_resolutions WHERE call_id=$1 AND generation=$2',
              [expected.id, expected.generation]
            )
          ).rowCount !== 0) ||
        !(evidenceOnly
          ? ['running', 'failed', 'canceled'].includes(run?.status)
          : run?.status === 'running') ||
        Number(run.lease_generation) !== expected.generation ||
        call.status !== 'unknown' ||
        Number(call.generation) !== expected.generation ||
        Number(call.attempt_count) !== expected.attempt_count ||
        call.provider_ref !== expected.provider_ref
      ) {
        await client.query('COMMIT');
        return false;
      }
      const r = resolution;
      const inserted = await client.query(
        `INSERT INTO ${evidenceOnly ? 'workflow_effect_attestations' : 'workflow_effect_resolutions'}(tenant_id,run_id,call_id,generation,resolution_key,intent_digest,outcome,request_digest,provider_ref,receipt_ref,receipt_digest,${evidenceOnly ? '' : 'result,'}reason,resolved_by,created_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,${evidenceOnly ? '$12,$13,$14' : '$12::jsonb,$13,$14,$15'}) ON CONFLICT DO NOTHING RETURNING call_id`,
        [
          r.tenant_id,
          r.run_id,
          r.call_id,
          r.generation,
          r.resolution_key,
          r.intent_digest,
          r.outcome,
          r.request_digest,
          r.provider_ref,
          r.receipt_ref,
          r.receipt_digest,
          ...(evidenceOnly ? [] : [JSON.stringify(r.result)]),
          r.reason,
          r.resolved_by,
          r.created_at
        ]
      );
      await client.query('COMMIT');
      return inserted.rowCount === 1;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async pendingHumanWaits(tenantId: string, userId: string, executionIds: string[], now: Date) {
    if (!executionIds.length) return [];
    if (executionIds.length > 100) throw new Error('Workflow attention batch exceeds page size');

    const result = await this.pool.query(
      `SELECT w.*,e.id AS execution_id,r.status AS run_status FROM workflow_runtime_waits w
       JOIN workflow_executions e ON e.agent_run_id=w.run_id AND e.tenant_id=w.tenant_id
       JOIN agent_runs r ON r.id=w.run_id AND r.tenant_id=w.tenant_id
       WHERE e.tenant_id=$1 AND e.created_by=$2 AND e.id=ANY($3::text[])
       AND e.status='running' AND e.cancel_requested_at IS NULL AND r.status='running'
       AND w.status='pending' AND w.node_kind IN ('Question','HumanApproval') AND w.deadline>$4
       AND COALESCE((w.configuration->>'runGeneration')::bigint,r.lease_generation)=r.lease_generation
       AND (r.driver_state->>'generation')::bigint=r.lease_generation
       AND EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(r.driver_state->'pending','[]'::jsonb)) p WHERE p->>'key'=w.request_key)`,
      [tenantId, userId, executionIds, now]
    );
    return result.rows.map((row) => workflowWaitRecord(row));
  }
  async observe(tenantId: string, runId: string, now: Date) {
    await this.pool.query(
      `UPDATE workflow_runtime_waits w SET status='cancelled',version=version+1,updated_at=$3 FROM agent_runs r WHERE w.run_id=r.id AND w.tenant_id=r.tenant_id AND w.run_id=$1 AND w.tenant_id=$2 AND w.status='pending' AND (r.status<>'running' OR COALESCE((w.configuration->>'runGeneration')::bigint,r.lease_generation)<>r.lease_generation)`,
      [runId, tenantId, now]
    );
    const [waits, calls] = await Promise.all([
      this.pool.query(
        'SELECT * FROM workflow_runtime_waits WHERE tenant_id=$1 AND run_id=$2 ORDER BY created_at,id',
        [tenantId, runId]
      ),
      this.pool.query(
        `${effects} WHERE r.tenant_id=$1 AND c.run_id=$2 AND c.side_effect<>'none' ORDER BY c.created_at,c.id`,
        [tenantId, runId]
      )
    ]);
    return {
      waits: waits.rows.map((row) => workflowWaitRecord(row)),
      effects: calls.rows.map((row) => workflowEffectRecord(row))
    };
  }
}
