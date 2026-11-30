import type { SqliteDatabase, SqliteValue } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import {
  assertWorkflowClaimOptions,
  replayWorkflowExecution,
  workflowExecutionRecord,
  type WorkflowExecutionStore,
  type WorkflowExecutionListFilter,
  type WorkflowExecutionUsage,
  type CreateWorkflowExecution,
  type WorkflowExecutionClaim,
  type WorkflowExecutionOutcome
} from './workflow-execution-store.js';

/** One SQLite owner serializes each atomic statement; claim predicates and ownership still fence stale workers. */
export class SqliteWorkflowExecutionStore implements WorkflowExecutionStore {
  constructor(private readonly db: SqliteDatabase) {}
  async initialize(): Promise<void> {
    await this.db.coordinate('schema:workflow-executions', () => this.initializeSchema());
  }
  private async initializeSchema(): Promise<void> {
    const version = Number(
      (
        await this.db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
          'workflow-executions'
        ])
      ).rows[0]?.['version'] ?? 0
    );
    if (version < 2)
      await this.db.migrate('workflow-executions', 1, [
        {
          sql: `CREATE TABLE IF NOT EXISTS workflow_executions (
      id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,workflow_id TEXT NOT NULL,
      runtime_authority TEXT NOT NULL CHECK(runtime_authority IN ('debug','production')),
      runtime_revision_id TEXT NOT NULL,runtime_revision_digest TEXT NOT NULL,workflow_plan_digest TEXT NOT NULL,
      trigger_id TEXT NOT NULL,trigger_kind TEXT NOT NULL,created_by TEXT NOT NULL,input TEXT NOT NULL CHECK(json_valid(input)),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','succeeded','failed','cancelled')),
      agent_run_id TEXT NOT NULL DEFAULT '',claimed_at TEXT,claimed_by TEXT NOT NULL DEFAULT '',cancel_requested_at TEXT,
      failure_code TEXT NOT NULL DEFAULT '',output TEXT CHECK(output IS NULL OR json_valid(output)),output_digest TEXT NOT NULL DEFAULT '',
      delivery_key TEXT NOT NULL DEFAULT '',parent_run_id TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,updated_at TEXT NOT NULL)`
        },
        {
          sql: `CREATE UNIQUE INDEX IF NOT EXISTS workflow_executions_delivery_key ON workflow_executions(tenant_id,delivery_key) WHERE delivery_key<>''`
        },
        {
          sql: `CREATE INDEX IF NOT EXISTS workflow_executions_claim ON workflow_executions(status,created_at) WHERE agent_run_id=''`
        },
        {
          sql: `CREATE INDEX IF NOT EXISTS workflow_executions_parent ON workflow_executions(tenant_id,parent_run_id) WHERE parent_run_id<>''`
        },
        {
          sql: `CREATE INDEX IF NOT EXISTS workflow_executions_active ON workflow_executions(status,updated_at) WHERE agent_run_id<>''`
        }
      ]);
    await this.db.migrate('workflow-executions', 2, [
      {
        sql: 'CREATE INDEX IF NOT EXISTS workflow_executions_owner_page ON workflow_executions(tenant_id,created_by,created_at DESC,id DESC)'
      }
    ]);
  }
  async create(input: CreateWorkflowExecution) {
    const now = new Date().toISOString();
    const result = await this.db.query(
      `INSERT INTO workflow_executions (id,tenant_id,workflow_id,runtime_authority,runtime_revision_id,runtime_revision_digest,workflow_plan_digest,trigger_id,trigger_kind,created_by,input,delivery_key,parent_run_id,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING *`,
      [
        newEntityId(),
        input.tenantId,
        input.workflowId,
        input.runtimeAuthority,
        input.runtimeRevisionId,
        input.runtimeRevisionDigest,
        input.workflowPlanDigest,
        input.triggerId,
        input.triggerKind,
        input.createdBy,
        JSON.stringify(input.input ?? null),
        input.deliveryKey ?? '',
        input.parentRunId ?? '',
        now,
        now
      ]
    );
    if (result.rows[0])
      return { execution: workflowExecutionRecord(result.rows[0], true), created: true };
    return replayWorkflowExecution(
      input.deliveryKey ? await this.findDelivery(input.tenantId, input.deliveryKey) : null,
      input
    );
  }
  async get(tenantId: string, id: string) {
    const row = (
      await this.db.query('SELECT * FROM workflow_executions WHERE tenant_id=? AND id=?', [
        tenantId,
        id
      ])
    ).rows[0];
    return row ? workflowExecutionRecord(row, true) : null;
  }
  async listOwned(
    tenantId: string,
    userId: string,
    limit: number,
    filter: WorkflowExecutionListFilter = {}
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      throw new Error('Invalid workflow list limit');
    const values: SqliteValue[] = [tenantId, userId];
    const bind = (value: SqliteValue) => {
      values.push(value);
      return '?';
    };
    const predicates = ['e.tenant_id=?', 'e.created_by=?'];
    if (filter.beforeId) {
      // Read the cursor timestamp in the database, preserving PostgreSQL sub-millisecond precision.
      predicates.push(
        `(e.created_at,e.id) < (SELECT c.created_at,c.id FROM workflow_executions c WHERE c.tenant_id=e.tenant_id AND c.created_by=e.created_by AND c.id=${bind(filter.beforeId)})`
      );
    }
    if (filter.runtimeRevisionId)
      predicates.push(`e.runtime_revision_id=${bind(filter.runtimeRevisionId)}`);
    if (filter.status) {
      const status =
        filter.status === 'queued'
          ? 'pending'
          : filter.status === 'cancelling'
            ? 'running'
            : filter.status;
      predicates.push(`e.status=${bind(status)}`);
      if (filter.status === 'running') predicates.push('e.cancel_requested_at IS NULL');
      if (filter.status === 'cancelling') predicates.push('e.cancel_requested_at IS NOT NULL');
    }
    const result = await this.db.query(
      `SELECT e.* FROM workflow_executions e WHERE ${predicates.join(' AND ')} ORDER BY e.created_at DESC,e.id DESC LIMIT ${bind(limit)}`,
      values
    );
    return result.rows.map((row) => workflowExecutionRecord(row, true));
  }
  async findDelivery(tenantId: string, deliveryKey: string) {
    if (!deliveryKey) return null;
    const row = (
      await this.db.query(
        'SELECT * FROM workflow_executions WHERE tenant_id=? AND delivery_key=?',
        [tenantId, deliveryKey]
      )
    ).rows[0];
    return row ? workflowExecutionRecord(row, true) : null;
  }
  async countSubtasks(tenantId: string, parentRunId: string) {
    const row = (
      await this.db.query(
        'SELECT count(*) AS count FROM workflow_executions WHERE tenant_id=? AND parent_run_id=?',
        [tenantId, parentRunId]
      )
    ).rows[0];
    return Number(row?.count ?? 0);
  }
  async usageByWorkflow(tenantId: string, workflowIds: readonly string[]) {
    const usage = new Map<string, WorkflowExecutionUsage>();
    const ids = [...new Set(workflowIds)].filter((id) => id.length > 0);
    if (ids.length === 0) return usage;
    const placeholders = ids.map(() => '?').join(',');
    const result = await this.db.query(
      `SELECT workflow_id,
         count(*) AS total,
         sum(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
         sum(CASE WHEN status IN ('pending','running') THEN 1 ELSE 0 END) AS active
       FROM workflow_executions WHERE tenant_id=? AND workflow_id IN (${placeholders})
       GROUP BY workflow_id`,
      [tenantId, ...ids]
    );
    for (const row of result.rows) {
      usage.set(String(row.workflow_id), {
        total: Number(row.total ?? 0),
        failed: Number(row.failed ?? 0),
        active: Number(row.active ?? 0)
      });
    }
    return usage;
  }
  async claimPending(input: { workerId: string; now?: Date; staleClaimMs: number; limit: number }) {
    assertWorkflowClaimOptions(input);
    const now = (input.now ?? new Date()).toISOString();
    const result = await this.db.query(
      `UPDATE workflow_executions SET status='running',claimed_at=?,claimed_by=?,version=version+1,updated_at=?
       WHERE id IN (SELECT id FROM workflow_executions WHERE agent_run_id=''
       AND (status='pending' OR (status='running' AND claimed_at IS NOT NULL AND claimed_at<?))
       ORDER BY created_at,id LIMIT ?) RETURNING *`,
      [
        now,
        input.workerId,
        now,
        new Date(Date.parse(now) - input.staleClaimMs).toISOString(),
        input.limit
      ]
    );
    return result.rows.map((row) => workflowExecutionRecord(row, true));
  }
  async attachRun(claim: WorkflowExecutionClaim, runId: string) {
    if (!claim.claimedAt || !runId) return false;
    const result = await this.db.query(
      `UPDATE workflow_executions SET agent_run_id=?,version=version+1,updated_at=?
       WHERE tenant_id=? AND id=? AND agent_run_id='' AND status='running' AND claimed_by=? AND claimed_at=?`,
      [runId, new Date().toISOString(), claim.tenantId, claim.id, claim.claimedBy, claim.claimedAt]
    );
    return result.changes === 1;
  }
  async finishClaim(
    claim: WorkflowExecutionClaim,
    outcome: { status: 'failed' | 'cancelled'; failureCode?: string }
  ) {
    if (!claim.claimedAt) return false;
    const result = await this.db.query(
      `UPDATE workflow_executions SET status=?,failure_code=?,version=version+1,updated_at=?
       WHERE tenant_id=? AND id=? AND agent_run_id='' AND status='running' AND claimed_by=? AND claimed_at=?`,
      [
        outcome.status,
        outcome.failureCode ?? '',
        new Date().toISOString(),
        claim.tenantId,
        claim.id,
        claim.claimedBy,
        claim.claimedAt
      ]
    );
    return result.changes === 1;
  }
  async listActive(limit: number) {
    return (
      await this.db.query(
        `SELECT * FROM workflow_executions WHERE agent_run_id<>'' AND status IN ('pending','running') ORDER BY updated_at,id LIMIT ?`,
        [limit]
      )
    ).rows.map((row) => workflowExecutionRecord(row, true));
  }
  async listCancellationRequests(limit: number) {
    return (
      await this.db.query(
        `SELECT * FROM workflow_executions WHERE agent_run_id<>'' AND status IN ('pending','running') AND cancel_requested_at IS NOT NULL ORDER BY cancel_requested_at,id LIMIT ?`,
        [limit]
      )
    ).rows.map((row) => workflowExecutionRecord(row, true));
  }
  async requestCancel(tenantId: string, id: string) {
    const now = new Date().toISOString();
    const row = (
      await this.db.query(
        `UPDATE workflow_executions SET version=version+CASE WHEN cancel_requested_at IS NULL THEN 1 ELSE 0 END,
       updated_at=CASE WHEN cancel_requested_at IS NULL THEN ? ELSE updated_at END,cancel_requested_at=COALESCE(cancel_requested_at,?)
       WHERE tenant_id=? AND id=? AND status IN ('pending','running') RETURNING *`,
        [now, now, tenantId, id]
      )
    ).rows[0];
    return row ? workflowExecutionRecord(row, true) : null;
  }
  async settle(outcome: WorkflowExecutionOutcome) {
    const result = await this.db.query(
      `UPDATE workflow_executions SET status=?,output=?,output_digest=?,failure_code=?,version=version+1,updated_at=?
       WHERE tenant_id=? AND id=? AND version=? AND agent_run_id<>'' AND status IN ('pending','running')`,
      [
        outcome.status,
        JSON.stringify(outcome.output ?? null),
        outcome.outputDigest ?? '',
        outcome.failureCode ?? '',
        new Date().toISOString(),
        outcome.tenantId,
        outcome.id,
        outcome.expectedVersion
      ]
    );
    return result.changes === 1;
  }
}
