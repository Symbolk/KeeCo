import {
  registerAgentExecutionRoutes,
  type AgentExecutionRoutesOptions
} from './native-agent-executions.js';
import { newEntityId } from '@keeco/ids';
import type { PgWorkflowRuntime } from '@keeco/execution-plane';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';

/**
 * P14/F06: workflow executions are REAL runtime work items. Production
 * admission seals the current (or client-pinned) published runtime revision
 * plus the trigger payload into workflow_executions; the workflow runtime's
 * drain claim (CAS + the durable `workflow:{executionId}` idempotency key)
 * submits them into the run ledger — never a second run per execution, never
 * a tracked-pending row. Observation, result and cancel read/project through
 * the same runtime; no route writes execution state directly anymore.
 *
 * Signals, questions, approvals and effect reconciliation persist subordinate
 * facts; GraphDriver consumes them through its versioned continuation.
 */

export interface RuntimeExecRouteOptions extends AgentExecutionRoutesOptions {
  pool: Pool;
  /** P14/F06 workflow runtime; absent = the workflow lanes stay fail-closed. */
  workflowRuntime?: PgWorkflowRuntime | null;
  wakeWorkflow?: () => void;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

/** Wire status presentation (client WorkflowExecutionStatus) from DB state. */
function wfStatusOf(row: QueryResultRow): string {
  const status = String(row['status'] ?? 'pending');
  if (status === 'pending') return 'queued';
  if (status === 'running' && row['cancel_requested_at'] != null) return 'cancelling';
  return status;
}

function wfExecWire(row: QueryResultRow): Record<string, unknown> {
  return {
    id: row['id'],
    tenantId: row['tenant_id'],
    deliveryId: row['id'],
    ...(row['session_id'] ? { sessionId: row['session_id'] } : {}),
    runtimeRevisionId: row['runtime_revision_id'] ?? '',
    runtimeAuthority: row['runtime_authority'] ?? 'production',
    runtimeRevisionDigest: row['runtime_revision_digest'] ?? '',
    workflowPlanDigest: row['workflow_plan_digest'] ?? '',
    triggerId: row['trigger_id'] ?? '',
    triggerKind: row['trigger_kind'] ?? 'manual',
    rootExecutionId: row['id'],
    depth: 0,
    status: wfStatusOf(row),
    deadline: row['deadline'] ? new Date(String(row['deadline'])).toISOString() : null,
    cancelRequestedAt: row['cancel_requested_at']
      ? new Date(String(row['cancel_requested_at'])).toISOString()
      : null,
    failureCode: row['failure_code'],
    version: Number(row['version']),
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

/** Observation result's execution projection → the wire view (camelCase). */
function wfExecWireOf(execution: {
  id: string;
  tenantId: string;
  runtimeAuthority: string;
  runtimeRevisionId: string;
  runtimeRevisionDigest: string;
  workflowPlanDigest: string;
  triggerId: string;
  triggerKind: string;
  status: string;
  cancelRequestedAt: string | null;
  failureCode: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}): Record<string, unknown> {
  const status =
    execution.status === 'pending'
      ? 'queued'
      : execution.status === 'running' && execution.cancelRequestedAt !== null
        ? 'cancelling'
        : execution.status;
  return {
    id: execution.id,
    tenantId: execution.tenantId,
    deliveryId: execution.id,
    runtimeRevisionId: execution.runtimeRevisionId,
    runtimeAuthority: execution.runtimeAuthority,
    runtimeRevisionDigest: execution.runtimeRevisionDigest,
    workflowPlanDigest: execution.workflowPlanDigest,
    triggerId: execution.triggerId,
    triggerKind: execution.triggerKind,
    rootExecutionId: execution.id,
    depth: 0,
    status,
    deadline: null,
    cancelRequestedAt: execution.cancelRequestedAt,
    failureCode: execution.failureCode,
    version: execution.version,
    createdAt: execution.createdAt,
    updatedAt: execution.updatedAt
  };
}

const ADMISSION_STATUS: Record<string, number> = {
  workflow_not_found: 404,
  workflow_runtime_revision_not_found: 404,
  agent_installation_not_found: 404,
  agent_release_revoked: 409,
  workflow_idempotency_conflict: 409,
  agent_graph_unsupported: 422,
  workflow_node_kind_unsupported: 422,
  model_dependency_unavailable: 422,
  workflow_input_invalid: 422,
  workflow_node_input_invalid: 422,
  workflow_node_output_invalid: 422,
  workflow_admission_failed: 500
};

export function registerRuntimeExecRoutes(
  app: FastifyInstance,
  options: RuntimeExecRouteOptions
): void {
  const { pool, authorize, resolveActor, workflowRuntime } = options;

  const requirePermission = async (
    request: FastifyRequest,
    permission: string,
    reply: FastifyReply
  ): Promise<{ tenantId: string; userId: string } | null> => {
    const actor = resolveActor(request);
    if (!actor) {
      reply.code(401).send({
        error: { code: 'authentication_required', message: 'Authentication is required.' }
      });
      return null;
    }
    if (!(await authorize(actor, permission))) {
      reply.code(403).send({ error: { code: 'forbidden', message: 'Permission is required.' } });
      return null;
    }
    return actor;
  };

  const sendAdmissionError = (error: unknown, reply: FastifyReply): boolean => {
    const code = String((error as { code?: unknown }).code ?? '');
    const status = ADMISSION_STATUS[code];
    if (status === undefined) return false;
    reply.code(status).send({
      error: {
        code,
        message: error instanceof Error ? error.message : 'workflow admission refused'
      }
    });
    return true;
  };

  registerAgentExecutionRoutes(app, options);

  // ==================== workflow executions ====================
  app.get('/api/runtime/v1/executions', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const rows = await pool.query<QueryResultRow>(
      `SELECT * FROM workflow_executions WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [actor.tenantId]
    );
    return reply.send({ items: rows.rows.map(wfExecWire) });
  });

  app.post('/api/runtime/v1/executions', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    if (!workflowRuntime)
      return reply.code(503).send({
        error: {
          code: 'workflow_runtime_unavailable',
          message:
            'Workflow execution admission requires the workflow runtime, which is not composed in this profile.'
        }
      });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const runtimeRevisionId = String(body['runtimeRevisionId'] ?? '').trim();
    const workflowId = String(body['workflowId'] ?? body['workflow_id'] ?? '').trim();
    const deliveryKey = String(body['deliveryKey'] ?? '').trim();
    const triggerId = String(body['triggerId'] ?? '').trim();
    const triggerKind = String(body['kind'] ?? '').trim() || 'manual';
    const payload = body['payload'];
    if (runtimeRevisionId === '' && workflowId === '')
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'runtimeRevisionId is required.' } });
    if (payload === undefined || payload === null)
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'payload is required.' } });
    // Admission seals the executable identity NOW (chain proof, plan
    // compilation, fail-closed node admission, live model pins); the drain
    // later submits under the sealed revision id, so a republication between
    // admission and claim cannot swap the executed content.
    let admitted: {
      workflowId: string;
      runtimeRevisionId: string;
      runtimeRevisionDigest: string;
      workflowPlanDigest: string;
    };
    try {
      admitted =
        runtimeRevisionId !== ''
          ? await workflowRuntime.admitProductionRevision(actor.tenantId, runtimeRevisionId)
          : await workflowRuntime.admitProduction(actor.tenantId, workflowId);
    } catch (error) {
      if (sendAdmissionError(error, reply)) return reply;
      throw error;
    }
    // Delivery idempotency: a repeated deliveryKey converges to the SAME
    // execution row (created: false), never a second run.
    if (deliveryKey !== '') {
      const existing = (
        await pool.query<QueryResultRow>(
          `SELECT * FROM workflow_executions
           WHERE tenant_id = $1 AND delivery_key = $2`,
          [actor.tenantId, deliveryKey]
        )
      ).rows[0];
      if (existing) return reply.send({ ...wfExecWire(existing), deliveryKey, created: false });
    }
    const inserted = (
      await pool.query<QueryResultRow>(
        `INSERT INTO workflow_executions
           (id, tenant_id, workflow_id, runtime_authority, runtime_revision_id,
            runtime_revision_digest, workflow_plan_digest, trigger_id, trigger_kind,
            created_by, input, delivery_key)
         VALUES ($1,$2,$3,'production',$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT DO NOTHING
         RETURNING *`,
        [
          newEntityId(),
          actor.tenantId,
          admitted.workflowId,
          admitted.runtimeRevisionId,
          admitted.runtimeRevisionDigest,
          admitted.workflowPlanDigest,
          triggerId,
          triggerKind,
          actor.userId,
          JSON.stringify(payload),
          deliveryKey
        ]
      )
    ).rows[0];
    if (inserted) {
      options.wakeWorkflow?.();
      return reply.code(201).send({ ...wfExecWire(inserted), created: true });
    }
    // ON CONFLICT raced with a duplicate deliveryKey delivery: converge.
    const raced = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM workflow_executions WHERE tenant_id = $1 AND delivery_key = $2`,
        [actor.tenantId, deliveryKey]
      )
    ).rows[0];
    if (raced) return reply.send({ ...wfExecWire(raced), deliveryKey, created: false });
    return reply.code(409).send({
      error: { code: 'workflow_idempotency_conflict', message: 'Execution insert conflicted.' }
    });
  });

  app.get('/api/runtime/v1/executions/detail', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT e.*, s.id AS session_id FROM workflow_executions e
         LEFT JOIN agent_runs r ON r.id=e.agent_run_id AND r.tenant_id=e.tenant_id
         LEFT JOIN sessions s ON s.id=r.session_id AND s.tenant_id=e.tenant_id
           AND s.lifecycle<>'tombstoned'
           AND EXISTS (SELECT 1 FROM session_memberships m
             WHERE m.session_id=s.id AND m.tenant_id=s.tenant_id
               AND m.principal_type='human' AND m.principal_id=$3 AND m.status='active')
         WHERE e.id = $1 AND e.tenant_id = $2`,
        [id, actor.tenantId, actor.userId]
      )
    ).rows[0];
    if (!row)
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Execution not found.' } });
    return reply.send(wfExecWire(row));
  });

  app.get('/api/runtime/v1/executions/observation', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    if (!workflowRuntime)
      return reply.code(503).send({
        error: {
          code: 'workflow_runtime_unavailable',
          message: 'Observation projection requires the workflow runtime.'
        }
      });
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    // Real ledger projection only: node runs from the driver-injected call
    // envelopes, checkpoints/events from the run store, summary derived.
    // Lanes without a backing subsystem are honestly EMPTY arrays (never
    // synthesized facts): tokens/waits/humanTasks/effects/nodeIO and
    // selectedPathIds stay empty until those projections exist.
    const observed = await workflowRuntime.observe(actor.tenantId, id);
    if (!observed)
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Execution not found.' } });
    return reply.send({
      execution: wfExecWireOf(observed.execution),
      nodeRuns: observed.nodeRuns,
      tokens: [],
      checkpoints: observed.checkpoints,
      waits: observed.waits,
      humanTasks: observed.humanTasks,
      effects: observed.effects,
      timeline: observed.timeline,
      nodeIO: [],
      summary: observed.summary
    });
  });

  app.get('/api/runtime/v1/executions/result', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    if (!workflowRuntime)
      return reply.code(503).send({
        error: {
          code: 'workflow_runtime_unavailable',
          message: 'Result projection requires the workflow runtime.'
        }
      });
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    const result = await workflowRuntime.result(actor.tenantId, id);
    if (!result)
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Execution not found.' } });
    return reply.send({ executionId: result.executionId, outputs: result.outputs });
  });

  app.post('/api/runtime/v1/executions/cancel', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    if (!workflowRuntime)
      return reply.code(503).send({
        error: {
          code: 'workflow_runtime_unavailable',
          message: 'Cancellation requires the workflow runtime.'
        }
      });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const id = String(body['executionID'] ?? '').trim();
    // Cancel is a REQUEST, never a direct state write: the marker converges
    // through the ledger run's own cancel path and the execution reaches
    // 'cancelled' only when the run does (the 'cancelling' wire status covers
    // the window).
    const accepted = await workflowRuntime.requestCancel(actor.tenantId, id);
    if (!accepted)
      return reply.code(404).send({
        error: { code: 'not_found', message: 'Execution not found or already terminal.' }
      });
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM workflow_executions WHERE id = $1 AND tenant_id = $2`,
        [id, actor.tenantId]
      )
    ).rows[0];
    options.wakeWorkflow?.();
    return reply.send(wfExecWire(row!));
  });

  const interactionStatus: Record<string, number> = {
    workflow_interaction_invalid: 422,
    workflow_interaction_conflict: 409,
    workflow_interaction_not_found: 404,
    workflow_interaction_forbidden: 403
  };
  const interaction = async (
    request: FastifyRequest,
    reply: FastifyReply,
    permission: string,
    action: (
      runtime: PgWorkflowRuntime,
      actor: { tenantId: string; userId: string }
    ) => Promise<unknown>
  ) => {
    const actor = await requirePermission(request, permission, reply);
    if (!actor) return reply;
    if (!workflowRuntime)
      return reply.code(503).send({
        error: { code: 'workflow_runtime_unavailable', message: 'Workflow runtime unavailable' }
      });
    try {
      const result = await action(workflowRuntime, actor);
      options.wakeWorkflow?.();
      return reply.send(result);
    } catch (error) {
      const code = String((error as { code?: string }).code ?? '');
      if (!interactionStatus[code]) throw error;
      return reply
        .code(interactionStatus[code]!)
        .send({ error: { code, message: error instanceof Error ? error.message : code } });
    }
  };
  const executionId = (request: FastifyRequest) =>
    String((request.query as { executionID?: string }).executionID ?? '');
  const bodyOf = (request: FastifyRequest): Record<string, unknown> => {
    if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body))
      throw Object.assign(new Error('Interaction body must be an object'), {
        code: 'workflow_interaction_invalid'
      });
    return request.body as Record<string, unknown>;
  };
  app.get('/api/runtime/v1/executions/effects/resolve', (request, reply) =>
    interaction(request, reply, 'workspace.access', (runtime, actor) =>
      runtime.graph.interactions.effectCandidate(
        actor.tenantId,
        executionId(request),
        String((request.query as { effectID?: string }).effectID ?? '')
      )
    )
  );
  app.post('/api/runtime/v1/executions/effects/resolve', (request, reply) =>
    interaction(request, reply, 'agent.manage', (runtime, actor) =>
      runtime.graph.interactions.resolveEffect(
        actor.tenantId,
        executionId(request),
        actor.userId,
        bodyOf(request)
      )
    )
  );
  app.post('/api/runtime/v1/executions/signals', (request, reply) =>
    interaction(request, reply, 'workspace.access', (runtime, actor) =>
      runtime.graph.interactions.signal(
        actor.tenantId,
        executionId(request),
        actor.userId,
        bodyOf(request)
      )
    )
  );
  app.post('/api/runtime/v1/executions/question-answer', (request, reply) =>
    interaction(request, reply, 'workspace.access', (runtime, actor) =>
      runtime.graph.interactions.signal(
        actor.tenantId,
        executionId(request),
        actor.userId,
        bodyOf(request),
        true
      )
    )
  );
  app.post('/api/runtime/v1/human-tasks/decisions', (request, reply) =>
    interaction(request, reply, 'workspace.access', (runtime, actor) =>
      runtime.graph.interactions.decide(
        actor.tenantId,
        actor.userId,
        String((request.query as { humanTaskID?: string }).humanTaskID ?? ''),
        bodyOf(request)
      )
    )
  );
}
