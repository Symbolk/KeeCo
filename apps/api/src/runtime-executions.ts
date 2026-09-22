import {
  registerAgentExecutionRoutes,
  type AgentExecutionRoutesOptions
} from './native-agent-executions.js';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';

/**
 * Agent execution reads and cancellation delegate to the native projection.
 * Legacy workflow tracking remains separate and is not proof of execution;
 * its execution/effect/signal adapter remains a migration gap.
 */

export interface RuntimeExecRouteOptions extends AgentExecutionRoutesOptions {
  pool: Pool;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

function wfExecWire(row: QueryResultRow): Record<string, unknown> {
  return {
    id: row['id'],
    tenantId: row['tenant_id'],
    deliveryId: row['id'],
    runtimeRevisionId: row['runtime_revision_id'] ?? '',
    runtimeAuthority: row['runtime_authority'] ?? 'production',
    runtimeRevisionDigest: row['runtime_revision_digest'] ?? '',
    workflowPlanDigest: row['workflow_plan_digest'] ?? '',
    triggerId: row['trigger_id'] ?? '',
    triggerKind: row['trigger_kind'] ?? 'manual',
    rootExecutionId: row['id'],
    depth: 0,
    status: row['status'],
    deadline: row['deadline'] ? new Date(String(row['deadline'])).toISOString() : null,
    cancelRequestedAt: null,
    failureCode: row['failure_code'],
    version: Number(row['version']),
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

export function registerRuntimeExecRoutes(
  app: FastifyInstance,
  options: RuntimeExecRouteOptions
): void {
  const { pool, authorize, resolveActor } = options;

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
    const body = (request.body ?? {}) as Record<string, unknown>;
    const workflowId = String(body['workflowId'] ?? body['workflow_id'] ?? '').trim();
    if (workflowId === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'workflowId is required.' } });
    }
    const id = `wexec_${randomUUID().slice(0, 16)}`;
    const inserted = (
      await pool.query<QueryResultRow>(
        `INSERT INTO workflow_executions (id, tenant_id, workflow_id, created_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
        [id, actor.tenantId, workflowId, actor.userId]
      )
    ).rows[0]!;
    return reply.code(201).send(wfExecWire(inserted));
  });

  app.get('/api/runtime/v1/executions/detail', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM workflow_executions WHERE id = $1 AND tenant_id = $2`,
        [id, actor.tenantId]
      )
    ).rows[0];
    if (!row) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Execution not found.' } });
    }
    return reply.send(wfExecWire(row));
  });

  app.get('/api/runtime/v1/executions/observation', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM workflow_executions WHERE id = $1 AND tenant_id = $2`,
        [id, actor.tenantId]
      )
    ).rows[0];
    if (!row) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Execution not found.' } });
    }
    return reply.send({ execution: wfExecWire(row), events: [] });
  });

  app.get('/api/runtime/v1/executions/result', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM workflow_executions WHERE id = $1 AND tenant_id = $2`,
        [id, actor.tenantId]
      )
    ).rows[0];
    if (!row) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Execution not found.' } });
    }
    return reply.send({ executionId: row['id'], status: row['status'], result: null });
  });

  app.post('/api/runtime/v1/executions/cancel', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const id = String(body['executionID'] ?? '').trim();
    const updated = (
      await pool.query<QueryResultRow>(
        `UPDATE workflow_executions
       SET status = 'cancelled', version = version + 1, updated_at = now()
       WHERE id = $1 AND tenant_id = $2 AND status IN ('pending', 'running')
       RETURNING *`,
        [id, actor.tenantId]
      )
    ).rows[0];
    if (!updated) {
      return reply.code(404).send({
        error: { code: 'not_found', message: 'Execution not found or already terminal.' }
      });
    }
    return reply.send(wfExecWire(updated));
  });

  // ---- honest boundaries: effects resolution and signals ----
  app.get('/api/runtime/v1/executions/effects/resolve', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'effects_unavailable',
        message: 'Effect resolution requires the workflow runtime adapters; not yet composed.'
      }
    });
  });

  app.post('/api/runtime/v1/executions/effects/resolve', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'effects_unavailable',
        message: 'Effect resolution requires the workflow runtime adapters; not yet composed.'
      }
    });
  });

  app.post('/api/runtime/v1/executions/signals', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'signals_unavailable',
        message: 'Signal subscription requires the workflow runtime adapters; not yet composed.'
      }
    });
  });

  app.post('/api/runtime/v1/executions/question-answer', async (_request, reply) => {
    return reply.code(503).send({
      error: {
        code: 'signals_unavailable',
        message: 'Question-answer requires the workflow runtime adapters; not yet composed.'
      }
    });
  });
}
