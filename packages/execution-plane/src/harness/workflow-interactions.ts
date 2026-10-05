import { createHash } from 'node:crypto';
import type { Pool, QueryResultRow } from 'pg';
import type { CallRecord, RunRecord } from '@keeco/agent-runtime';
import {
  encodeGraphValue,
  parseGraphValue,
  evaluateGraphExpression,
  type GraphValue,
  type GraphNodeRequest,
  type GraphPortPollResult
} from '@keeco/agent-runtime/graph';

export class WorkflowInteractionError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}
const refused = (code: string, message: string): never => {
  throw new WorkflowInteractionError(code, message);
};
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)])
    );
  return value;
}
export const workflowDigest = (value: unknown): string =>
  `sha256:${createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')}`;
function requireText(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192)
    return refused('workflow_interaction_invalid', `${name} must be nonempty text`);
  return value;
}
export function projectNodeOutputs(request: GraphNodeRequest, value: GraphValue): GraphValue {
  return {
    kind: 'object',
    fields: Object.fromEntries(
      request.node.outputs.map((output) => [
        output.name,
        value.kind === 'object' && Object.hasOwn(value.fields, output.name)
          ? value.fields[output.name]!
          : value
      ])
    )
  };
}
const valueOf = (value: unknown): GraphValue => parseGraphValue(JSON.stringify(value));
const pathOf = (request: GraphNodeRequest): string =>
  request.path.map((part) => part.key).join('/');

/** Persistent interaction facts, subordinate to the single Run/Graph checkpoint.
 * No timer, signal or decision mutates the Run. The graph polls these facts
 * and commits continuation through its ordinary generation/version CAS. */
export class WorkflowInteractions {
  constructor(
    private readonly pool: Pool,
    private readonly now: () => Date = () => new Date()
  ) {}

  async poll(
    request: GraphNodeRequest,
    run: RunRecord,
    call?: CallRecord,
    context?: { deadlineAt: Date }
  ): Promise<GraphPortPollResult | null> {
    if (call?.status === 'unknown') return this.pollUnknown(request, run, call);
    if (call) return null;
    const node = request.node;
    if (!['Wait', 'EventReceive', 'Question', 'HumanApproval'].includes(node.kind)) return null;
    const config =
      node.kind === 'Wait'
        ? node.config.wait
        : node.kind === 'EventReceive'
          ? node.config.eventReceive
          : node.kind === 'Question'
            ? node.config.question
            : node.kind === 'HumanApproval'
              ? node.config.humanApproval
              : null;
    if (!config) return null;
    let persistedConfig: Record<string, unknown> = {
      ...config,
      ...(node.displayName ? { nodeDisplayName: node.displayName } : {})
    };
    if (node.kind === 'Question') {
      try {
        const question = evaluateGraphExpression(node.config.question.question, {
          outputs: new Map(request.outputs.map((item) => [item.name, item.value])),
          locals: new Map(request.locals.map((item) => [item.name, item.value]))
        });
        if (question.kind !== 'string') throw new Error('Question must evaluate to text');
        persistedConfig = { ...persistedConfig, prompt: question.value };
      } catch (error) {
        return {
          kind: 'ready',
          outcome: 'failed',
          code: 'workflow_node_input_invalid',
          message: error instanceof Error ? error.message : 'Invalid question'
        };
      }
    }
    const now = this.now();
    const duration = node.kind === 'Wait' ? node.config.wait.durationSeconds : undefined;
    const kind =
      node.kind === 'Wait' && duration !== undefined
        ? 'timer'
        : node.kind === 'HumanApproval'
          ? 'approval'
          : 'event';
    const deadline = new Date(
      Math.min(
        now.getTime() + config.timeoutSeconds * 1000,
        run.createdAt.getTime() + (run.budget.runDeadlineMs ?? Infinity),
        context?.deadlineAt.getTime() ?? Infinity
      )
    );
    const notBefore = new Date(now.getTime() + (duration ?? 0) * 1000);
    const id = `wait:${request.key}`;
    // Stable key makes creation idempotent across worker restart and parallel polls.
    await this.pool.query(
      `INSERT INTO workflow_runtime_waits
      (id,tenant_id,run_id,request_key,node_id,node_kind,path_id,kind,not_before,deadline,configuration,input)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb) ON CONFLICT (run_id,request_key) DO NOTHING`,
      [
        id,
        run.tenantId,
        run.id,
        request.key,
        node.id,
        node.kind,
        pathOf(request),
        kind,
        notBefore,
        deadline,
        JSON.stringify(persistedConfig),
        encodeGraphValue(request.input)
      ]
    );
    await this.pool.query(
      `UPDATE workflow_runtime_waits SET status = CASE
        WHEN kind = 'timer' AND not_before <= $2 AND not_before <= deadline THEN 'signalled' ELSE 'timed_out' END,
        version = version + 1, updated_at = $2
      WHERE id = $1 AND status = 'pending' AND (deadline <= $2 OR (kind = 'timer' AND not_before <= $2))`,
      [id, now]
    );
    const row = (
      await this.pool.query<QueryResultRow>('SELECT * FROM workflow_runtime_waits WHERE id = $1', [
        id
      ])
    ).rows[0]!;
    if (row['status'] === 'pending') return { kind: 'waiting' };
    if (row['status'] === 'rejected' || row['status'] === 'cancelled')
      return {
        kind: 'ready',
        outcome: 'failed',
        code:
          row['status'] === 'rejected' ? 'workflow_approval_rejected' : 'workflow_wait_cancelled',
        message: `Node ${node.id}: ${row['status']}`
      };
    const port = row['status'] === 'timed_out' ? 'timeout' : 'success';
    const value =
      node.kind === 'Question'
        ? valueOf({ answer: row['payload']?.answer ?? '' })
        : row['payload'] === null
          ? request.input
          : valueOf(row['payload']);
    return {
      kind: 'ready',
      outcome: 'succeeded',
      outputs: projectNodeOutputs(request, value),
      port
    };
  }

  private async pollUnknown(
    request: GraphNodeRequest,
    run: RunRecord,
    call: CallRecord
  ): Promise<GraphPortPollResult> {
    const resolution = (
      await this.pool.query<QueryResultRow>(
        `SELECT * FROM workflow_effect_resolutions
      WHERE tenant_id = $1 AND run_id = $2 AND call_id = $3 AND generation = $4`,
        [run.tenantId, run.id, call.id, call.generation]
      )
    ).rows[0];
    if (!resolution) return { kind: 'waiting' };
    if (resolution['outcome'] === 'confirmed_not_applied')
      return {
        kind: 'ready',
        outcome: 'failed',
        code: 'workflow_effect_not_applied',
        message: resolution['reason']
      };
    // Result bytes are mandatory: a reference or an operator assertion cannot
    // fabricate schema-valid output. API validates the digest of these bytes.
    return {
      kind: 'ready',
      outcome: 'succeeded',
      outputs: projectNodeOutputs(request, valueOf(resolution['result'])),
      port: 'success'
    };
  }

  private async execution(tenantId: string, executionId: string): Promise<QueryResultRow> {
    const row = (
      await this.pool.query<QueryResultRow>(
        `SELECT e.*,r.status AS run_status,r.lease_generation
      FROM workflow_executions e JOIN agent_runs r ON r.id = e.agent_run_id
      WHERE e.id = $1 AND e.tenant_id = $2`,
        [executionId, tenantId]
      )
    ).rows[0];
    if (!row) return refused('workflow_interaction_not_found', 'Execution not found');
    return row;
  }

  private waitView(row: QueryResultRow, executionId: string): Record<string, unknown> {
    return {
      id: row['id'],
      executionId,
      nodeRunId: row['request_key'],
      ...(typeof row['configuration']?.nodeDisplayName === 'string'
        ? { displayName: row['configuration'].nodeDisplayName }
        : {}),
      pathId: row['path_id'],
      kind: row['kind'],
      subscriptionKey: row['configuration']?.eventType ?? row['id'],
      status: row['status'],
      notBefore: row['not_before'].toISOString(),
      deadline: row['deadline'].toISOString(),
      hasSignalDigest: row['signal_digest'] !== null,
      requiresAnswer: row['node_kind'] === 'Question',
      ...(row['node_kind'] === 'Question'
        ? {
            question: row['configuration'].prompt,
            options: row['configuration'].options,
            ...(typeof row['payload']?.answer === 'string' ? { answer: row['payload'].answer } : {})
          }
        : {}),
      version: Number(row['version']),
      createdAt: row['created_at'].toISOString(),
      updatedAt: row['updated_at'].toISOString()
    };
  }

  async signal(
    tenantId: string,
    executionId: string,
    userId: string,
    body: Record<string, unknown>,
    answer = false
  ): Promise<Record<string, unknown>> {
    const execution = await this.execution(tenantId, executionId);
    const id = requireText(body['waitSubscriptionId'], 'waitSubscriptionId');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Run lock serializes signals with cancellation, rewind and driver commit.
      const run = (
        await client.query<QueryResultRow>(
          'SELECT status FROM agent_runs WHERE id = $1 FOR UPDATE',
          [execution['agent_run_id']]
        )
      ).rows[0];
      const row = (
        await client.query<QueryResultRow>(
          `SELECT * FROM workflow_runtime_waits
        WHERE id = $1 AND tenant_id = $2 AND run_id = $3 FOR UPDATE`,
          [id, tenantId, execution['agent_run_id']]
        )
      ).rows[0];
      if (!row) return refused('workflow_interaction_not_found', 'Wait not found');
      if (
        row['node_kind'] === 'HumanApproval' ||
        (answer ? row['node_kind'] !== 'Question' : row['node_kind'] === 'Question')
      )
        return refused('workflow_interaction_invalid', 'Use the matching decision/answer endpoint');
      const payload = answer
        ? { answer: requireText(body['answer'], 'answer') }
        : (body['payload'] ?? { signalKey: requireText(body['signalKey'], 'signalKey') });
      const digest = workflowDigest(payload);
      const signalKey = answer ? digest : requireText(body['signalKey'], 'signalKey');
      if (!answer && requireText(body['signalDigest'], 'signalDigest') !== digest)
        return refused('workflow_interaction_invalid', 'Signal digest does not match payload');
      if (
        answer &&
        row['configuration'].options?.length &&
        !row['configuration'].options.includes((payload as { answer: string }).answer)
      )
        return refused('workflow_interaction_invalid', 'Answer is outside the declared options');
      if (row['signal_key'] === signalKey && row['signal_digest'] === digest) {
        await client.query('COMMIT');
        return this.waitView(row, executionId);
      }
      if (
        run?.['status'] !== 'running' ||
        row['status'] !== 'pending' ||
        row['deadline'] <= this.now()
      )
        return refused('workflow_interaction_conflict', 'Execution or wait is no longer pending');
      if (
        !Number.isSafeInteger(body['expectedVersion']) ||
        Number(row['version']) !== body['expectedVersion']
      )
        return refused('workflow_interaction_conflict', 'Wait version changed');
      const result = await client.query<QueryResultRow>(
        `UPDATE workflow_runtime_waits SET status = 'signalled',
        signal_key = $2,signal_digest = $3,payload = $4::jsonb,decided_by = $5,version = version + 1,updated_at = now()
        WHERE id = $1 RETURNING *`,
        [id, signalKey, digest, JSON.stringify(payload), userId]
      );
      await client.query('COMMIT');
      return this.waitView(result.rows[0]!, executionId);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async decide(
    tenantId: string,
    userId: string,
    taskId: string,
    body: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Select identity first; lock Run before the subordinate interaction row.
      const identity = (
        await client.query<QueryResultRow>(
          'SELECT run_id FROM workflow_runtime_waits WHERE id = $1 AND tenant_id = $2',
          [taskId, tenantId]
        )
      ).rows[0];
      if (!identity) return refused('workflow_interaction_not_found', 'Task not found');
      const run = (
        await client.query<QueryResultRow>(
          'SELECT status FROM agent_runs WHERE id = $1 FOR UPDATE',
          [identity['run_id']]
        )
      ).rows[0];
      const executionId = String(
        (
          await client.query<QueryResultRow>(
            'SELECT id FROM workflow_executions WHERE agent_run_id = $1 AND tenant_id = $2',
            [identity['run_id'], tenantId]
          )
        ).rows[0]?.['id'] ?? ''
      );
      const row = (
        await client.query<QueryResultRow>(
          'SELECT * FROM workflow_runtime_waits WHERE id = $1 FOR UPDATE',
          [taskId]
        )
      ).rows[0]!;
      if (row['node_kind'] !== 'HumanApproval')
        return refused('workflow_interaction_invalid', 'Not an approval task');
      const config = row['configuration'];
      if (!config.approverUserIds?.includes(userId))
        return refused('workflow_interaction_forbidden', 'User is not a declared approver');
      if (typeof body['approved'] !== 'boolean')
        return refused('workflow_interaction_invalid', 'approved must be boolean');
      const key = requireText(body['decisionKey'], 'decisionKey');
      const digest = workflowDigest({ approved: body['approved'] });
      if (requireText(body['decisionDigest'], 'decisionDigest') !== digest)
        return refused('workflow_interaction_invalid', 'Decision digest mismatch');
      const decisions = row['decisions'] as {
        userId: string;
        key: string;
        digest: string;
        approved: boolean;
      }[];
      const existing = decisions.find(
        (decision) => decision.userId === userId || decision.key === key
      );
      if (existing) {
        if (existing.userId !== userId || existing.key !== key || existing.digest !== digest)
          return refused('workflow_interaction_conflict', 'Decision identity conflicts');
        await client.query('COMMIT');
        return this.humanView(row, executionId);
      }
      if (
        run?.['status'] !== 'running' ||
        row['status'] !== 'pending' ||
        row['deadline'] <= this.now() ||
        Number(row['version']) !== body['expectedVersion']
      )
        return refused('workflow_interaction_conflict', 'Task version or status changed');
      decisions.push({ userId, key, digest, approved: body['approved'] });
      const approved =
        body['approved'] &&
        (config.approvalMode !== 'all' ||
          config.approverUserIds.every((id: string) =>
            decisions.some((decision) => decision.userId === id && decision.approved)
          ));
      const status = !body['approved'] ? 'rejected' : approved ? 'signalled' : 'pending';
      const updated = (
        await client.query<QueryResultRow>(
          `UPDATE workflow_runtime_waits SET decisions = $2::jsonb,
        status = $3,decided_by = $4,version = version + 1,updated_at = now() WHERE id = $1 RETURNING *`,
          [taskId, JSON.stringify(decisions), status, userId]
        )
      ).rows[0]!;
      await client.query('COMMIT');
      return this.humanView(updated, executionId);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  private humanView(row: QueryResultRow, executionId = ''): Record<string, unknown> {
    return {
      ...this.waitView(row, executionId),
      policyRef: row['configuration'].policyRef,
      approverUserIds: row['configuration'].approverUserIds ?? [],
      approvalMode: row['configuration'].approvalMode ?? 'any',
      decisionCount: row['decisions'].length,
      status: row['status'] === 'signalled' ? 'approved' : row['status'],
      hasDecision: row['decisions'].length > 0,
      decidedBy: row['decided_by'] ?? ''
    };
  }

  async effectCandidate(
    tenantId: string,
    executionId: string,
    callId: string
  ): Promise<Record<string, unknown>> {
    const execution = await this.execution(tenantId, executionId);
    const call = (
      await this.pool.query<QueryResultRow>(
        `SELECT c.*, (SELECT a.target_id FROM agent_attempts a
      WHERE a.call_id = c.id ORDER BY a.dispatched_at DESC LIMIT 1) AS provider_ref FROM agent_calls c
      WHERE c.id = $1 AND c.run_id = $2 AND c.status = 'unknown'`,
        [callId, execution['agent_run_id']]
      )
    ).rows[0];
    if (!call) return refused('workflow_interaction_not_found', 'Unknown effect not found');
    return {
      effectId: call['id'],
      effectKey: call['id'],
      status: 'unknown',
      version: Number(call['attempt_count']),
      fenceToken: Number(call['generation']),
      requestDigest: workflowDigest(call['input']),
      providerRef: call['provider_ref'],
      attemptNumber: Number(call['attempt_count']),
      failureCode: call['error']?.code ?? 'unknown_side_effect'
    };
  }

  async resolveEffect(
    tenantId: string,
    executionId: string,
    userId: string,
    body: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const execution = await this.execution(tenantId, executionId);
    const callId = requireText(body['effectKey'], 'effectKey');
    const key = requireText(body['resolutionKey'], 'resolutionKey');
    const outcome = body['outcome'];
    if (outcome !== 'confirmed_applied' && outcome !== 'confirmed_not_applied')
      return refused('workflow_interaction_invalid', 'Invalid resolution outcome');
    const receiptRef = requireText(body['receiptRef'], 'receiptRef');
    const reason = requireText(body['reason'], 'reason');
    // Inline receipt bytes are required to continue an applied effect. The
    // existing client may supply only a ref; report 422 until bytes are supplied.
    const result = body['result'] ?? null;
    const receiptDigest = requireText(body['receiptDigest'], 'receiptDigest');
    if (
      outcome === 'confirmed_applied' &&
      (result === null || workflowDigest(result) !== receiptDigest)
    )
      return refused(
        'workflow_interaction_invalid',
        'Applied resolution needs result bytes matching receiptDigest'
      );
    const intentDigest = workflowDigest(body);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const run = (
        await client.query<QueryResultRow>(
          'SELECT status,lease_generation FROM agent_runs WHERE id = $1 FOR UPDATE',
          [execution['agent_run_id']]
        )
      ).rows[0];
      const replay = (
        await client.query<QueryResultRow>(
          'SELECT * FROM workflow_effect_resolutions WHERE tenant_id = $1 AND run_id = $2 AND resolution_key = $3',
          [tenantId, execution['agent_run_id'], key]
        )
      ).rows[0];
      if (replay) {
        if (replay['intent_digest'] !== intentDigest)
          return refused('workflow_interaction_conflict', 'Resolution key conflicts');
        await client.query('COMMIT');
        return this.resolutionView(replay, false);
      }
      const call = (
        await client.query<QueryResultRow>(
          'SELECT * FROM agent_calls WHERE id = $1 AND run_id = $2 FOR UPDATE',
          [callId, execution['agent_run_id']]
        )
      ).rows[0];
      const provider = (
        await client.query<QueryResultRow>(
          'SELECT target_id FROM agent_attempts WHERE call_id = $1 ORDER BY dispatched_at DESC LIMIT 1',
          [callId]
        )
      ).rows[0];
      if (
        !call ||
        !provider ||
        call['status'] !== 'unknown' ||
        run?.['status'] !== 'running' ||
        Number(run['lease_generation']) !== Number(call['generation']) ||
        Number(call['attempt_count']) !== body['expectedVersion'] ||
        Number(call['generation']) !== body['expectedFenceToken'] ||
        workflowDigest(call['input']) !== body['expectedRequestDigest'] ||
        provider?.['target_id'] !== body['expectedProviderRef']
      )
        return refused(
          'workflow_interaction_conflict',
          'Effect identity, version or fence changed'
        );
      const inserted = (
        await client.query<QueryResultRow>(
          `INSERT INTO workflow_effect_resolutions
        (tenant_id,run_id,call_id,generation,resolution_key,intent_digest,outcome,request_digest,provider_ref,receipt_ref,receipt_digest,result,reason,resolved_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14) RETURNING *`,
          [
            tenantId,
            execution['agent_run_id'],
            callId,
            call['generation'],
            key,
            intentDigest,
            outcome,
            body['expectedRequestDigest'],
            provider['target_id'],
            receiptRef,
            receiptDigest,
            JSON.stringify(result),
            reason,
            userId
          ]
        )
      ).rows[0]!;
      await client.query('COMMIT');
      return this.resolutionView(inserted, true);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if ((error as { code?: string }).code === '23505')
        return refused('workflow_interaction_conflict', 'Resolution identity already exists');
      throw error;
    } finally {
      client.release();
    }
  }
  private resolutionView(row: QueryResultRow, created: boolean): Record<string, unknown> {
    return {
      created,
      effect: {
        effectKey: row['call_id'],
        status: row['outcome'],
        version: 1,
        fenceToken: Number(row['generation']),
        requestDigest: row['request_digest'],
        providerRef: row['provider_ref']
      },
      resolution: {
        resolutionKey: row['resolution_key'],
        outcome: row['outcome'],
        effectVersion: 1,
        receiptRef: row['receipt_ref'],
        receiptDigest: row['receipt_digest'],
        resolvedByUserId: row['resolved_by'],
        reason: row['reason'],
        createdAt: row['created_at'].toISOString()
      }
    };
  }

  async observe(
    tenantId: string,
    executionId: string,
    runId: string
  ): Promise<{
    waits: Record<string, unknown>[];
    humanTasks: Record<string, unknown>[];
    effects: Record<string, unknown>[];
  }> {
    await this.pool.query(
      `UPDATE workflow_runtime_waits w SET status = 'cancelled',version = version + 1,updated_at = now()
      FROM agent_runs r WHERE w.run_id = r.id AND w.run_id = $1 AND w.tenant_id = $2
      AND w.status = 'pending' AND r.status <> 'running'`,
      [runId, tenantId]
    );
    const waits = (
      await this.pool.query<QueryResultRow>(
        'SELECT * FROM workflow_runtime_waits WHERE run_id = $1 AND tenant_id = $2 ORDER BY created_at,id',
        [runId, tenantId]
      )
    ).rows;
    const effects = (
      await this.pool.query<QueryResultRow>(
        `SELECT c.*,x.outcome AS resolved_outcome FROM agent_calls c
      LEFT JOIN workflow_effect_resolutions x ON x.call_id = c.id AND x.generation = c.generation
      WHERE c.run_id = $1 AND c.side_effect <> 'none' ORDER BY c.created_at,c.id`,
        [runId]
      )
    ).rows;
    return {
      waits: waits
        .filter((row) => row['node_kind'] !== 'HumanApproval')
        .map((row) => this.waitView(row, executionId)),
      humanTasks: waits
        .filter((row) => row['node_kind'] === 'HumanApproval')
        .map((row) => ({ ...this.humanView(row), executionId })),
      effects: effects.map((row) => ({
        id: row['id'],
        nodeRunId: row['id'],
        effectKey: row['id'],
        class: row['side_effect'],
        status: row['resolved_outcome'] ?? row['status'],
        requestDigest: workflowDigest(row['input']),
        hasResult: row['result'] !== null,
        attemptNumber: row['attempt_count'],
        version: row['attempt_count'],
        failureCode: row['error']?.code,
        createdAt: row['created_at'].toISOString(),
        updatedAt: row['updated_at'].toISOString()
      }))
    };
  }
}
