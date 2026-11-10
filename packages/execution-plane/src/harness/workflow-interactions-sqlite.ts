import type { SqliteDatabase } from '@keeco/storage';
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

/** Uses the existing native graph waits table; no second local interaction ledger. */
export class SqliteWorkflowInteractionStore implements WorkflowInteractionStore {
  private initialized: Promise<void> | undefined;
  constructor(private readonly db: SqliteDatabase) {}
  initialize(): Promise<void> {
    return (this.initialized ??= this.migrate());
  }
  private async migrate() {
    await this.db.coordinate('schema:workflow-interactions', async () => {
      const previous = Number(
        (
          await this.db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
            'graph-waits'
          ])
        ).rows[0]?.version ?? 0
      );
      if (previous <= 1) {
        await this.db.migrate('graph-waits', 1, [
          {
            sql: `CREATE TABLE native_graph_waits(
      id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,run_id TEXT NOT NULL,request_key TEXT NOT NULL,
      node_id TEXT NOT NULL,node_kind TEXT NOT NULL,path_id TEXT NOT NULL,kind TEXT NOT NULL,
      not_before INTEGER NOT NULL,deadline INTEGER NOT NULL,configuration TEXT NOT NULL,input TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',payload TEXT,version INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(run_id,request_key))`
          }
        ]);
      }
      if (previous <= 2)
        await this.db.migrate('graph-waits', 2, [
          { sql: 'ALTER TABLE native_graph_waits ADD COLUMN signal_key TEXT' },
          { sql: 'ALTER TABLE native_graph_waits ADD COLUMN signal_digest TEXT' },
          { sql: "ALTER TABLE native_graph_waits ADD COLUMN decisions TEXT NOT NULL DEFAULT '[]'" },
          { sql: 'ALTER TABLE native_graph_waits ADD COLUMN decided_by TEXT' },
          {
            sql: `CREATE TABLE workflow_effect_resolutions(
        tenant_id TEXT NOT NULL,run_id TEXT NOT NULL REFERENCES agent_runs(id),call_id TEXT NOT NULL REFERENCES agent_calls(id),
        generation INTEGER NOT NULL,resolution_key TEXT NOT NULL,intent_digest TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK(outcome IN ('confirmed_applied','confirmed_not_applied')),
        request_digest TEXT NOT NULL,provider_ref TEXT NOT NULL,receipt_ref TEXT NOT NULL,receipt_digest TEXT NOT NULL,
        result TEXT,reason TEXT NOT NULL,resolved_by TEXT NOT NULL,created_at INTEGER NOT NULL,
        PRIMARY KEY(call_id,generation),UNIQUE(tenant_id,run_id,resolution_key))`
          },
          {
            sql: "CREATE INDEX native_graph_waits_pending ON native_graph_waits(tenant_id,run_id) WHERE status='pending'"
          }
        ]);
      // Keep the execution domain readable by v2 hosts. Preserve the original
      // checksum on databases already upgraded by the early v3 implementation.
      const receiptMigration = [
        {
          sql: `CREATE TABLE workflow_effect_attestations(
        tenant_id TEXT NOT NULL,run_id TEXT NOT NULL REFERENCES agent_runs(id),call_id TEXT NOT NULL REFERENCES agent_calls(id),
        generation INTEGER NOT NULL,resolution_key TEXT NOT NULL,intent_digest TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK(outcome IN ('confirmed_applied','confirmed_not_applied')),
        request_digest TEXT NOT NULL,provider_ref TEXT NOT NULL,receipt_ref TEXT NOT NULL,receipt_digest TEXT NOT NULL,
        reason TEXT NOT NULL,resolved_by TEXT NOT NULL,created_at INTEGER NOT NULL,
        PRIMARY KEY(call_id,generation), UNIQUE(tenant_id,run_id,resolution_key))`
        }
      ];
      if (previous >= 3) await this.db.migrate('graph-waits', 3, receiptMigration);
      else await this.db.migrate('workflow-effect-attestations', 1, receiptMigration);
    });
  }
  async ensureAndPoll(facts: GraphWaitFacts, now: Date): Promise<GraphWaitState> {
    await this.initialize();
    const instant = now.getTime();
    const result = await this.db.transaction([
      {
        sql: `INSERT INTO native_graph_waits(id,tenant_id,run_id,request_key,node_id,node_kind,path_id,kind,not_before,deadline,configuration,input,created_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? FROM agent_runs WHERE id=? AND tenant_id=? AND status='running'
        ON CONFLICT(run_id,request_key) DO NOTHING`,
        params: [
          facts.id,
          facts.tenant_id,
          facts.run_id,
          facts.request_key,
          facts.node_id,
          facts.node_kind,
          facts.path_id,
          facts.kind,
          facts.not_before.getTime(),
          facts.deadline.getTime(),
          JSON.stringify(facts.configuration),
          JSON.stringify(facts.input),
          instant,
          instant,
          facts.run_id,
          facts.tenant_id
        ]
      },
      {
        sql: `UPDATE native_graph_waits SET status=CASE
        WHEN NOT EXISTS(SELECT 1 FROM agent_runs WHERE id=? AND tenant_id=? AND status='running') THEN 'cancelled'
        WHEN kind='timer' AND not_before<=? AND not_before<=deadline THEN 'signalled' ELSE 'timed_out' END,
        version=version+1,updated_at=? WHERE run_id=? AND tenant_id=? AND request_key=? AND status='pending'
        AND (deadline<=? OR (kind='timer' AND not_before<=?) OR NOT EXISTS(SELECT 1 FROM agent_runs WHERE id=? AND tenant_id=? AND status='running'))`,
        params: [
          facts.run_id,
          facts.tenant_id,
          instant,
          instant,
          facts.run_id,
          facts.tenant_id,
          facts.request_key,
          instant,
          instant,
          facts.run_id,
          facts.tenant_id
        ]
      },
      {
        sql: 'SELECT status,payload FROM native_graph_waits WHERE run_id=? AND tenant_id=? AND request_key=?',
        params: [facts.run_id, facts.tenant_id, facts.request_key]
      }
    ]);
    const row = result[2]!.rows[0];
    return row
      ? {
          status: String(row.status),
          payload: row.payload === null ? null : JSON.parse(String(row.payload))
        }
      : { status: 'cancelled', payload: null };
  }
  async execution(tenantId: string, executionId: string) {
    await this.initialize();
    const row = (
      await this.db.query(
        'SELECT r.id FROM workflow_executions e JOIN agent_runs r ON r.id=e.agent_run_id AND r.tenant_id=e.tenant_id WHERE e.tenant_id=? AND e.id=?',
        [tenantId, executionId]
      )
    ).rows[0];
    return row ? { runId: String(row.id) } : null;
  }
  async wait(tenantId: string, id: string) {
    await this.initialize();
    const row = (
      await this.db.query(
        `SELECT w.*,r.status AS run_status,
      (SELECT e.id FROM workflow_executions e WHERE e.agent_run_id=w.run_id AND e.tenant_id=w.tenant_id ORDER BY e.id LIMIT 1) AS execution_id
      FROM native_graph_waits w JOIN agent_runs r ON r.id=w.run_id AND r.tenant_id=w.tenant_id WHERE w.tenant_id=? AND w.id=?`,
        [tenantId, id]
      )
    ).rows[0];
    return row ? workflowWaitRecord(row, true) : null;
  }
  async updateWait(expected: WorkflowWaitRecord, update: WorkflowWaitUpdate, now: Date) {
    await this.initialize();
    const result = await this.db.transaction([
      {
        sql: `UPDATE native_graph_waits SET status=?,payload=?,signal_key=?,signal_digest=?,decisions=?,decided_by=?,version=version+1,updated_at=?
      WHERE id=? AND tenant_id=? AND run_id=? AND version=? AND status='pending' AND deadline>?
      AND EXISTS(SELECT 1 FROM agent_runs r WHERE r.id=? AND r.tenant_id=? AND r.status='running'
        AND json_extract(r.driver_state,'$.generation')=r.lease_generation
        AND EXISTS(SELECT 1 FROM json_each(r.driver_state,'$.pending') p WHERE json_extract(p.value,'$.key')=?)) RETURNING id`,
        params: [
          update.status,
          JSON.stringify(update.payload),
          update.signal_key,
          update.signal_digest,
          JSON.stringify(update.decisions),
          update.decided_by,
          now.getTime(),
          expected.id,
          expected.tenant_id,
          expected.run_id,
          expected.version,
          now.getTime(),
          expected.run_id,
          expected.tenant_id,
          expected.request_key
        ]
      }
    ]);
    return result[0]!.rows.length === 1;
  }
  async effect(tenantId: string, runId: string, callId: string) {
    await this.initialize();
    const row = (
      await this.db.query(`${effects} WHERE r.tenant_id=? AND c.run_id=? AND c.id=?`, [
        tenantId,
        runId,
        callId
      ])
    ).rows[0];
    return row ? workflowEffectRecord(row, true) : null;
  }
  async resolution(
    tenantId: string,
    runId: string,
    identity: { key: string } | { callId: string; generation: number },
    evidenceOnly = false
  ) {
    await this.initialize();
    const row = (
      await this.db.query(
        `SELECT * FROM ${evidenceOnly ? 'workflow_effect_attestations' : 'workflow_effect_resolutions'} WHERE tenant_id=? AND run_id=? AND ${'key' in identity ? 'resolution_key=?' : 'call_id=? AND generation=?'}`,
        [
          tenantId,
          runId,
          ...('key' in identity ? [identity.key] : [identity.callId, identity.generation])
        ]
      )
    ).rows[0];
    return row ? workflowEffectResolution(row, true) : null;
  }
  async insertResolution(
    expected: WorkflowEffectRecord,
    r: WorkflowEffectResolution,
    evidenceOnly = false
  ) {
    await this.initialize();
    const result = await this.db.transaction([
      {
        sql: `INSERT INTO ${evidenceOnly ? 'workflow_effect_attestations' : 'workflow_effect_resolutions'}(tenant_id,run_id,call_id,generation,resolution_key,intent_digest,outcome,request_digest,provider_ref,receipt_ref,receipt_digest,${evidenceOnly ? '' : 'result,'}reason,resolved_by,created_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,${evidenceOnly ? '' : '?,'}?,?,? FROM agent_calls c JOIN agent_runs r ON r.id=c.run_id
      WHERE r.id=? AND r.tenant_id=? AND ${evidenceOnly ? "r.status IN ('running','failed','canceled')" : "r.status='running'"} AND r.lease_generation=?
      AND c.id=? AND c.status='unknown' AND c.generation=? AND c.attempt_count=? AND c.input=?
      ${evidenceOnly ? 'AND NOT EXISTS(SELECT 1 FROM workflow_effect_resolutions x WHERE x.call_id=c.id AND x.generation=c.generation)' : ''}
      AND (SELECT a.target_id FROM agent_attempts a WHERE a.call_id=c.id ORDER BY a.dispatched_at DESC,a.id DESC LIMIT 1)=?
      ON CONFLICT DO NOTHING RETURNING call_id`,
        params: [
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
          r.created_at.getTime(),
          expected.run_id,
          expected.tenant_id,
          expected.generation,
          expected.id,
          expected.generation,
          expected.attempt_count,
          JSON.stringify(expected.input),
          expected.provider_ref
        ]
      }
    ]);
    return result[0]!.rows.length === 1;
  }
  async pendingHumanWaits(tenantId: string, userId: string, executionIds: string[], now: Date) {
    if (!executionIds.length) return [];
    if (executionIds.length > 100) throw new Error('Workflow attention batch exceeds page size');
    await this.initialize();
    const result = await this.db.query(
      `SELECT w.*,e.id AS execution_id,r.status AS run_status FROM native_graph_waits w
       JOIN workflow_executions e ON e.agent_run_id=w.run_id AND e.tenant_id=w.tenant_id
       JOIN agent_runs r ON r.id=w.run_id AND r.tenant_id=w.tenant_id
       WHERE e.tenant_id=? AND e.created_by=? AND e.id IN (${executionIds.map(() => '?').join(',')})
       AND e.status='running' AND e.cancel_requested_at IS NULL AND r.status='running'
       AND w.status='pending' AND w.node_kind IN ('Question','HumanApproval') AND w.deadline>?
       AND COALESCE(json_extract(w.configuration,'$.runGeneration'),r.lease_generation)=r.lease_generation
       AND json_extract(r.driver_state,'$.generation')=r.lease_generation
       AND EXISTS(SELECT 1 FROM json_each(r.driver_state,'$.pending') p WHERE json_extract(p.value,'$.key')=w.request_key)`,
      [tenantId, userId, ...executionIds, now.getTime()]
    );
    return result.rows.map((row) => workflowWaitRecord(row, true));
  }
  async observe(tenantId: string, runId: string, now: Date) {
    await this.initialize();
    const result = await this.db.transaction([
      {
        sql: `UPDATE native_graph_waits SET status='cancelled',version=version+1,updated_at=? WHERE tenant_id=? AND run_id=? AND status='pending'
        AND EXISTS(SELECT 1 FROM agent_runs r WHERE r.id=native_graph_waits.run_id AND r.tenant_id=native_graph_waits.tenant_id AND (r.status<>'running' OR COALESCE(json_extract(native_graph_waits.configuration,'$.runGeneration'),r.lease_generation)<>r.lease_generation))`,
        params: [now.getTime(), tenantId, runId]
      },
      {
        sql: 'SELECT * FROM native_graph_waits WHERE tenant_id=? AND run_id=? ORDER BY created_at,id',
        params: [tenantId, runId]
      },
      {
        sql: `${effects} WHERE r.tenant_id=? AND c.run_id=? AND c.side_effect<>'none' ORDER BY c.created_at,c.id`,
        params: [tenantId, runId]
      }
    ]);
    return {
      waits: result[1]!.rows.map((row) => workflowWaitRecord(row, true)),
      effects: result[2]!.rows.map((row) => workflowEffectRecord(row, true))
    };
  }
}
