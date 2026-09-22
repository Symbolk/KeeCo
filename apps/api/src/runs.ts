import type { FastifyInstance } from 'fastify';
import type { MonitorService } from '@keeco/monitor';
import type { RunEventsPage, RunEvent, RunPublic } from '@keeco/contracts';
import {
  runEventsPageSchema,
  runPublicSchema,
  runSubmitSchema,
  toolApprovalDecisionSchema
} from '@keeco/contracts';
import type {
  AgentRunService,
  EventsPage,
  ExecutionPrincipal,
  RunEventRow,
  RunRecord,
  RunScope,
  RunStore,
  SubmissionRefusal
} from '@keeco/agent-runtime';
import { isDriverState, toolUserArguments, approvalDigest } from '@keeco/agent-runtime';

export interface RunRoutesOptions {
  service: AgentRunService;
  store: RunStore;
  scope: RunScope;
  monitor: MonitorService;
  /**
   * Non-blocking execution kick (R09): handlers call it after a durable
   * accept so a long model call never blocks the submission response. The
   * app's single-flight pump owns the actual dispatch loop.
   */
  kickExecution: () => void;
  /**
   * E01 server-side principal derivation: turns the session-guarded request
   * principal into the ExecutionPrincipal the run binds to. Absent on the
   * trusted-local profile (no identity) — runs stay binding-free there.
   */
  principalOf?: (request: import('fastify').FastifyRequest) => ExecutionPrincipal | null;
}

/**
 * E01 refusal → HTTP status. Authority degradations are retryable (503);
 * identity/authorization refusals are 403; an undeclared capability is a
 * client error (400). Nothing about a refusal ever reaches the ledger.
 * E01 H1: a missing history authority is retryable (503), malformed history
 * references are a client error (400), ownership/drift refusals stay 403.
 */
function refusalStatus(reason: SubmissionRefusal): number {
  switch (reason) {
    case 'missing_service':
    case 'model_unavailable':
    case 'history_unavailable':
      return 503;
    case 'unknown_capability':
    case 'model_parameters_invalid':
    case 'graph_semantics_unsupported':
    case 'history_invalid':
      return 400;
    case 'model_parameter_profile_drift':
      return 409;
    default:
      return 403;
  }
}

function toPublic(run: RunRecord): RunPublic {
  return runPublicSchema.parse({
    runId: run.id,
    tenantId: run.tenantId,
    workspaceId: run.workspaceId,
    status: run.status,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
    failure: run.failure,
    output: run.output,
    budget: run.budget,
    usage: run.usage,
    leaseGeneration: run.leaseGeneration,
    barrier: run.barrier ? { active: run.barrier.active, reason: run.barrier.reason } : null
  });
}

function toEvent(row: RunEventRow): RunEvent {
  return {
    eventId: String(row.eventSeq),
    runId: row.runId,
    type: row.type,
    occurredAt: row.occurredAt.toISOString(),
    payload: row.payload
  };
}

function toEventPage(page: EventsPage): RunEventsPage {
  return runEventsPageSchema.parse({
    events: page.events.map(toEvent),
    cursor: String(page.cursor),
    gap: page.gap,
    snapshotRequired: page.snapshotRequired
  });
}

/**
 * S1 run API. Long tasks survive client disconnects: submission hands the run
 * to the ledger, the background dispatcher drives it to completion, and these
 * handlers only read authority state. Scope is local-trusted until S2 auth.
 */
export function registerRunRoutes(app: FastifyInstance, options: RunRoutesOptions): void {
  const { service, store, scope, monitor, kickExecution, principalOf } = options;

  const scopeOf = (request: import('fastify').FastifyRequest): RunScope => {
    const principal = principalOf?.(request);
    return principal ? { tenantId: principal.tenantId, workspaceId: principal.workspaceId } : scope;
  };
  const visible = (request: import('fastify').FastifyRequest, run: RunRecord): boolean => {
    const current = scopeOf(request);
    const principal = principalOf?.(request);
    return (
      run.tenantId === current.tenantId &&
      run.workspaceId === current.workspaceId &&
      (!principal ||
        (run.input.principal?.subject.kind === principal.subject.kind &&
          run.input.principal.subject.id === principal.subject.id))
    );
  };

  app.post('/api/v1/runs', async (request, reply) => {
    const parsed = runSubmitSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: 'INVALID_SUBMISSION',
          message: 'Run submission failed schema validation',
          requestId: request.id
        }
      });
    }
    // E01: the principal is derived from the authenticated context only —
    // never from the body — and every submission (free runs included) must
    // resolve to a sealed binding before any ledger row exists.
    const submitted = await service.submit(parsed.data, {
      principal: principalOf ? principalOf(request) : null
    });
    if (submitted.outcome === 'refused') {
      return reply.code(refusalStatus(submitted.reason)).send({
        error: {
          code: 'RUN_REFUSED',
          message: `Run submission refused: ${submitted.reason} (${submitted.message})`,
          requestId: request.id
        }
      });
    }
    if (submitted.outcome === 'conflict') {
      return reply.code(409).send({
        error: {
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Idempotency key already used with a different request body',
          requestId: request.id
        }
      });
    }
    // Durable accept only: execution is kicked without awaiting it, so a slow
    // model call never blocks the submission response (R09). The response
    // reflects the accepted ledger state; progress arrives via run polling
    // and the event cursor.
    kickExecution();
    const run = await store.getRun(submitted.run.id);
    return reply.code(submitted.outcome === 'created' ? 202 : 200).send({
      outcome: submitted.outcome,
      run: toPublic(run ?? submitted.run)
    });
  });

  app.get('/api/v1/runs', async (request) => {
    const query = request.query as Record<string, string | undefined>;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 20) || 20, 1), 100);
    const afterCreatedAt =
      query['afterCreatedAt'] && !Number.isNaN(Date.parse(query['afterCreatedAt']))
        ? new Date(query['afterCreatedAt'])
        : undefined;
    const afterRunId = query['afterRunId'];
    const runs = await store.listRuns(scopeOf(request), {
      ...(principalOf?.(request) ? { ownerId: principalOf(request)!.subject.id } : {}),
      limit,
      ...(afterCreatedAt && afterRunId ? { afterCreatedAt, afterRunId } : {})
    });
    return { runs: runs.map(toPublic) };
  });

  app.get('/api/v1/runs/:runId', async (request, reply) => {
    const { runId } = request.params as { runId: string };
    const run = await store.getRun(runId);
    if (!run || !visible(request, run)) {
      return reply.code(404).send({
        error: { code: 'RUN_NOT_FOUND', message: 'Run not found', requestId: request.id }
      });
    }
    return { run: toPublic(run) };
  });

  app.get('/api/v1/runs/:runId/events', async (request, reply) => {
    const { runId } = request.params as { runId: string };
    const query = request.query as Record<string, string | undefined>;
    const afterRaw = Number(query['after'] ?? 0);
    const after = Number.isInteger(afterRaw) && afterRaw >= 0 ? afterRaw : 0;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 100) || 100, 1), 500);
    const run = await store.getRun(runId);
    if (!run || !visible(request, run)) {
      return reply.code(404).send({
        error: { code: 'RUN_NOT_FOUND', message: 'Run not found', requestId: request.id }
      });
    }
    // Cursor protocol: on snapshotRequired the client re-reads the run state
    // and restarts the event cursor from zero.
    return toEventPage(await store.listEvents(runId, after, limit));
  });

  app.get('/api/v1/runs/:runId/checkpoints', async (request, reply) => {
    const { runId } = request.params as { runId: string };
    const run = await store.getRun(runId);
    if (!run || !visible(request, run)) {
      return reply.code(404).send({
        error: { code: 'RUN_NOT_FOUND', message: 'Run not found', requestId: request.id }
      });
    }
    const checkpoints = await store.listCheckpoints(runId);
    return {
      checkpoints: checkpoints.map((checkpoint) => ({
        checkpointId: checkpoint.id,
        reason: checkpoint.reason,
        generation: checkpoint.generation,
        createdAt: checkpoint.createdAt.toISOString(),
        // The checkpoint payload is internal driver state; expose only whether
        // it is structurally restorable.
        restorable: isDriverState(checkpoint.state)
      }))
    };
  });

  app.get('/api/v1/runs/:runId/approvals', async (request, reply) => {
    const { runId } = request.params as { runId: string };
    const run = await store.getRun(runId);
    const principal = principalOf?.(request);
    if (!run || !principal || principal.subject.kind !== 'user' || !visible(request, run)) {
      return reply.code(404).send({
        error: { code: 'RUN_NOT_FOUND', message: 'Run not found', requestId: request.id }
      });
    }
    const calls = await store.listCalls(runId);
    return {
      approvals: calls
        .filter((call) => call.approval)
        .map((call) => ({
          callId: call.id,
          generation: call.generation,
          capabilityId: call.capabilityId,
          capabilityVersion: call.capabilityVersion,
          arguments: toolUserArguments(call.input),
          sideEffect: call.sideEffect,
          ...call.approval,
          actionable:
            call.approval?.status === 'pending' &&
            call.status === 'intended' &&
            run.status === 'running' &&
            !run.barrier.active &&
            call.generation === run.leaseGeneration &&
            Date.now() - run.createdAt.getTime() <= run.budget.runDeadlineMs &&
            call.approval.requestDigest === approvalDigest(run, call)
        }))
    };
  });

  app.post('/api/v1/runs/:runId/approvals/:callId', async (request, reply) => {
    const { runId, callId } = request.params as { runId: string; callId: string };
    const run = await store.getRun(runId);
    const principal = principalOf?.(request);
    if (!run || !principal || principal.subject.kind !== 'user' || !visible(request, run)) {
      return reply.code(404).send({
        error: { code: 'RUN_NOT_FOUND', message: 'Run not found', requestId: request.id }
      });
    }
    const parsed = toolApprovalDecisionSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({
        error: {
          code: 'INVALID_APPROVAL',
          message: 'A decision and exact request digest are required',
          requestId: request.id
        }
      });
    const result = await store.decideApproval({
      ...parsed.data,
      runId,
      callId,
      principal,
      now: new Date()
    });
    if (result.outcome === 'rejected')
      return reply.code(result.reason === 'not-found' ? 404 : 409).send({
        error: { code: 'APPROVAL_REFUSED', message: result.reason, requestId: request.id }
      });
    kickExecution();
    return result;
  });

  app.post('/api/v1/runs/:runId/cancel', async (request, reply) => {
    const { runId } = request.params as { runId: string };
    // Resource scope (same rule as the read routes): the tenant/workspace of
    // the configured scope must match the run before any state-changing
    // service call — a foreign run is indistinguishable from a missing one
    // and cancel must leave zero ledger side effects.
    const run = await store.getRun(runId);
    if (!run || !visible(request, run)) {
      return reply.code(404).send({
        error: { code: 'RUN_NOT_FOUND', message: 'Run not found', requestId: request.id }
      });
    }
    const canceled = await service.cancel(runId);
    if (canceled.outcome === 'rejected') {
      const code = canceled.reason === 'run-missing' ? 404 : 409;
      return reply.code(code).send({
        error: {
          code: canceled.reason === 'run-missing' ? 'RUN_NOT_FOUND' : 'RUN_TERMINAL',
          message: `Cancel rejected: ${canceled.reason}`,
          requestId: request.id
        }
      });
    }
    return { outcome: canceled.outcome, run: toPublic(canceled.run) };
  });

  app.post('/api/v1/runs/:runId/rewind', async (request, reply) => {
    const { runId } = request.params as { runId: string };
    const body = request.body as { checkpointId?: unknown } | null;
    if (typeof body?.checkpointId !== 'string' || body.checkpointId.length === 0) {
      return reply.code(400).send({
        error: {
          code: 'INVALID_REWIND',
          message: 'rewind requires a checkpointId',
          requestId: request.id
        }
      });
    }
    // Resource scope before any state change: rewind on a foreign-scope run
    // must 404 without recording a rewind request or touching the ledger
    // (no generation bump, no barrier, no checkpoint side effects).
    const scoped = await store.getRun(runId);
    if (!scoped || !visible(request, scoped)) {
      return reply.code(404).send({
        error: { code: 'RUN_NOT_FOUND', message: 'Run not found', requestId: request.id }
      });
    }
    monitor.record({
      layer: 'L1',
      level: 'info',
      component: 'api',
      name: 'run.rewind_requested',
      message: `Rewind requested for ${runId}`,
      requestId: request.id
    });
    const rewound = await service.rewind(runId, body.checkpointId);
    if (rewound.outcome === 'rewound') {
      kickExecution();
      return { outcome: 'rewound', run: toPublic((await store.getRun(runId)) ?? rewound.run) };
    }
    const missing = rewound.reason === 'run-missing' || rewound.reason === 'checkpoint-missing';
    return reply.code(missing ? 404 : 409).send({
      error: {
        code: missing ? 'NOT_FOUND' : 'REWIND_REJECTED',
        message: `Rewind rejected: ${rewound.reason}`,
        requestId: request.id
      }
    });
  });
}
