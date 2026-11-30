import type { Pool } from 'pg';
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

export class PgWorkflowExecutionStore implements WorkflowExecutionStore {
  constructor(private readonly pool: Pool) {}
  async create(input: CreateWorkflowExecution) {
    const result = await this.pool.query(
      `INSERT INTO workflow_executions (id,tenant_id,workflow_id,runtime_authority,runtime_revision_id,runtime_revision_digest,workflow_plan_digest,trigger_id,trigger_kind,created_by,input,delivery_key,parent_run_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING RETURNING *`,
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
        input.parentRunId ?? ''
      ]
    );
    if (result.rows[0])
      return { execution: workflowExecutionRecord(result.rows[0]), created: true };
    return replayWorkflowExecution(
      input.deliveryKey ? await this.findDelivery(input.tenantId, input.deliveryKey) : null,
      input
    );
  }
  async get(tenantId: string, id: string) {
    const row = (
      await this.pool.query('SELECT * FROM workflow_executions WHERE tenant_id=$1 AND id=$2', [
        tenantId,
        id
      ])
    ).rows[0];
    return row ? workflowExecutionRecord(row) : null;
  }
  async listOwned(
    tenantId: string,
    userId: string,
    limit: number,
    filter: WorkflowExecutionListFilter = {}
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      throw new Error('Invalid workflow list limit');
    const values: unknown[] = [tenantId, userId];
    const bind = (value: unknown) => {
      values.push(value);
      return `$${values.length}`;
    };
    const predicates = ['e.tenant_id=$1', 'e.created_by=$2'];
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
    const result = await this.pool.query(
      `SELECT e.* FROM workflow_executions e WHERE ${predicates.join(' AND ')} ORDER BY e.created_at DESC,e.id DESC LIMIT ${bind(limit)}`,
      values
    );
    return result.rows.map((row) => workflowExecutionRecord(row));
  }
  async findDelivery(tenantId: string, deliveryKey: string) {
    if (!deliveryKey) return null;
    const row = (
      await this.pool.query(
        'SELECT * FROM workflow_executions WHERE tenant_id=$1 AND delivery_key=$2',
        [tenantId, deliveryKey]
      )
    ).rows[0];
    return row ? workflowExecutionRecord(row) : null;
  }
  async countSubtasks(tenantId: string, parentRunId: string) {
    const row = (
      await this.pool.query(
        'SELECT count(*) AS count FROM workflow_executions WHERE tenant_id=$1 AND parent_run_id=$2',
        [tenantId, parentRunId]
      )
    ).rows[0];
    return Number(row?.count ?? 0);
  }
  async usageByWorkflow(tenantId: string, workflowIds: readonly string[]) {
    const usage = new Map<string, WorkflowExecutionUsage>();
    const ids = [...new Set(workflowIds)].filter((id) => id.length > 0);
    if (ids.length === 0) return usage;
    const result = await this.pool.query(
      `SELECT workflow_id,
         count(*) AS total,
         count(*) FILTER (WHERE status='failed') AS failed,
         count(*) FILTER (WHERE status IN ('pending','running')) AS active
       FROM workflow_executions WHERE tenant_id=$1 AND workflow_id=ANY($2::text[])
       GROUP BY workflow_id`,
      [tenantId, ids]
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
    const result = await this.pool.query(
      `WITH candidate AS (
       SELECT id FROM workflow_executions WHERE keeco_owns_execution(execution_scope) AND agent_run_id=''
       AND (status='pending' OR (status='running' AND claimed_at IS NOT NULL AND claimed_at<COALESCE($3::timestamptz,date_trunc('milliseconds',now()))-make_interval(secs=>$1::double precision)))
       ORDER BY created_at,id LIMIT $2 FOR UPDATE SKIP LOCKED)
       UPDATE workflow_executions e SET status='running',claimed_at=COALESCE($3::timestamptz,date_trunc('milliseconds',now())),claimed_by=$4,version=version+1,updated_at=COALESCE($3::timestamptz,now())
       FROM candidate WHERE e.id=candidate.id RETURNING e.*`,
      [input.staleClaimMs / 1000, input.limit, input.now, input.workerId]
    );
    return result.rows.map((row) => workflowExecutionRecord(row));
  }
  async attachRun(claim: WorkflowExecutionClaim, runId: string) {
    if (!claim.claimedAt || !runId) return false;
    const result = await this.pool.query(
      `UPDATE workflow_executions SET agent_run_id=$3,version=version+1,updated_at=now()
       WHERE tenant_id=$1 AND id=$2 AND agent_run_id='' AND status='running' AND claimed_by=$4 AND claimed_at=$5 AND keeco_owns_execution(execution_scope)`,
      [claim.tenantId, claim.id, runId, claim.claimedBy, claim.claimedAt]
    );
    return result.rowCount === 1;
  }
  async finishClaim(
    claim: WorkflowExecutionClaim,
    outcome: { status: 'failed' | 'cancelled'; failureCode?: string }
  ) {
    if (!claim.claimedAt) return false;
    const result = await this.pool.query(
      `UPDATE workflow_executions SET status=$3,failure_code=$4,version=version+1,updated_at=now()
       WHERE tenant_id=$1 AND id=$2 AND agent_run_id='' AND status='running' AND claimed_by=$5 AND claimed_at=$6 AND keeco_owns_execution(execution_scope)`,
      [
        claim.tenantId,
        claim.id,
        outcome.status,
        outcome.failureCode ?? '',
        claim.claimedBy,
        claim.claimedAt
      ]
    );
    return result.rowCount === 1;
  }
  async listActive(limit: number) {
    return (
      await this.pool.query(
        `SELECT * FROM workflow_executions WHERE keeco_owns_execution(execution_scope) AND agent_run_id<>'' AND status IN ('pending','running') ORDER BY updated_at,id LIMIT $1`,
        [limit]
      )
    ).rows.map((row) => workflowExecutionRecord(row));
  }
  async listCancellationRequests(limit: number) {
    return (
      await this.pool.query(
        `SELECT * FROM workflow_executions WHERE keeco_owns_execution(execution_scope) AND agent_run_id<>'' AND status IN ('pending','running') AND cancel_requested_at IS NOT NULL ORDER BY cancel_requested_at,id LIMIT $1`,
        [limit]
      )
    ).rows.map((row) => workflowExecutionRecord(row));
  }
  async requestCancel(tenantId: string, id: string) {
    const row = (
      await this.pool.query(
        `UPDATE workflow_executions SET version=version+CASE WHEN cancel_requested_at IS NULL THEN 1 ELSE 0 END,
       updated_at=CASE WHEN cancel_requested_at IS NULL THEN now() ELSE updated_at END,cancel_requested_at=COALESCE(cancel_requested_at,now())
       WHERE tenant_id=$1 AND id=$2 AND status IN ('pending','running') RETURNING *`,
        [tenantId, id]
      )
    ).rows[0];
    return row ? workflowExecutionRecord(row) : null;
  }
  async settle(outcome: WorkflowExecutionOutcome) {
    const result = await this.pool.query(
      `UPDATE workflow_executions SET status=$4,output=$5,output_digest=$6,failure_code=$7,version=version+1,updated_at=now()
       WHERE tenant_id=$1 AND id=$2 AND version=$3 AND agent_run_id<>'' AND status IN ('pending','running') AND keeco_owns_execution(execution_scope)`,
      [
        outcome.tenantId,
        outcome.id,
        outcome.expectedVersion,
        outcome.status,
        JSON.stringify(outcome.output ?? null),
        outcome.outputDigest ?? '',
        outcome.failureCode ?? ''
      ]
    );
    return result.rowCount === 1;
  }
}
