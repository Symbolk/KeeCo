import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';

/**
 * Runtime execution surfaces — agent executions (trigger/observe/result/
 * cancel with plugin catalog revisions) and workflow executions (create/
 * list/detail/cancel with effects/signals honest boundaries). Both are
 * backed by migration 0063 tables; the trigger creates a real tracked
 * execution row and the observation/result endpoints project its actual
 * state. Effects resolution and signal subscription honestly answer 503
 * until the workflow runtime adapters compose.
 */

export interface RuntimeExecRouteOptions {
  pool: Pool;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

function agentExecWire(row: QueryResultRow): Record<string, unknown> {
  return {
    id: row['id'],
    tenantId: row['tenant_id'],
    agentId: row['agent_id'],
    runtimeRevisionId: row['runtime_revision_id'],
    runtimeAuthority: row['runtime_authority'] ?? 'production',
    runtimeRevisionDigest: row['runtime_revision_digest'],
    agentPlanDigest: row['agent_plan_digest'],
    triggerId: row['trigger_id'],
    triggerKind: row['trigger_kind'],
    runtimeSessionId: row['runtime_session_id'],
    conversationId: row['conversation_id'],
    status: row['status'],
    failureCode: row['failure_code'],
    deadline: row['deadline'] ? new Date(String(row['deadline'])).toISOString() : null,
    cancelRequestedAt: row['cancel_requested_at']
      ? new Date(String(row['cancel_requested_at'])).toISOString()
      : null,
    attemptCount: Number(row['attempt_count']),
    maxAttempts: Number(row['max_attempts']),
    version: Number(row['version']),
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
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

  // ==================== agent executions ====================
  app.post('/api/runtime/v1/agent-executions', async (request, reply) => {
    const actor = await requirePermission(request, 'agent.manage', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const agentId = String(body['agentId'] ?? '').trim();
    if (agentId === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'agentId is required.' } });
    }
    const id = `aexec_${randomUUID().slice(0, 16)}`;
    const inserted = (
      await pool.query<QueryResultRow>(
        `INSERT INTO agent_executions (id, tenant_id, agent_id, trigger_kind, created_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [id, actor.tenantId, agentId, String(body['triggerKind'] ?? 'manual'), actor.userId]
      )
    ).rows[0]!;
    return reply.code(201).send(agentExecWire(inserted));
  });

  app.get('/api/runtime/v1/agent-executions/detail', async (request, reply) => {
    const actor = await requirePermission(request, 'agent.manage', reply);
    if (!actor) return reply;
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    if (id === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'executionID is required.' } });
    }
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM agent_executions WHERE id = $1 AND tenant_id = $2`,
        [id, actor.tenantId]
      )
    ).rows[0];
    if (!row) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Execution not found.' } });
    }
    return reply.send(agentExecWire(row));
  });

  app.get('/api/runtime/v1/agent-executions/observation', async (request, reply) => {
    const actor = await requirePermission(request, 'agent.manage', reply);
    if (!actor) return reply;
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM agent_executions WHERE id = $1 AND tenant_id = $2`,
        [id, actor.tenantId]
      )
    ).rows[0];
    if (!row) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Execution not found.' } });
    }
    return reply.send({
      execution: agentExecWire(row),
      events: [],
      observations: []
    });
  });

  app.get('/api/runtime/v1/agent-executions/result', async (request, reply) => {
    const actor = await requirePermission(request, 'agent.manage', reply);
    if (!actor) return reply;
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM agent_executions WHERE id = $1 AND tenant_id = $2`,
        [id, actor.tenantId]
      )
    ).rows[0];
    if (!row) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Execution not found.' } });
    }
    return reply.send({
      executionId: row['id'],
      status: row['status'],
      result: row['result'] !== '' ? row['result'] : null,
      failureCode: row['failure_code']
    });
  });

  app.post('/api/runtime/v1/agent-executions/cancel', async (request, reply) => {
    const actor = await requirePermission(request, 'agent.manage', reply);
    if (!actor) return reply;
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    if (id === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'executionID is required.' } });
    }
    const updated = (
      await pool.query<QueryResultRow>(
        `UPDATE agent_executions
       SET status = 'cancelled', cancel_requested_at = now(), version = version + 1, updated_at = now()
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
    return reply.send(agentExecWire(updated));
  });

  app.get('/api/runtime/v1/agent-executions/plugins', async (request, reply) => {
    const actor = await requirePermission(request, 'agent.manage', reply);
    if (!actor) return reply;
    const id = String((request.query as { executionID?: string }).executionID ?? '').trim();
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT id FROM agent_executions WHERE id = $1 AND tenant_id = $2`,
        [id, actor.tenantId]
      )
    ).rows[0];
    if (!row) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Execution not found.' } });
    }
    const pins = await pool.query<QueryResultRow>(
      `SELECT * FROM agent_execution_plugin_pins WHERE agent_execution_id = $1`,
      [id]
    );
    return reply.send({
      executionId: id,
      plugins: pins.rows.map((pin) => ({
        key: pin['plugin_key'],
        revision: pin['revision'],
        pinnedAt: new Date(String(pin['pinned_at'])).toISOString()
      }))
    });
  });

  app.post('/api/runtime/v1/agent-executions/plugins/revisions', async (request, reply) => {
    const actor = await requirePermission(request, 'agent.manage', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as {
      executionID?: string;
      pluginKey?: string;
      revision?: string;
    };
    const id = String(body['executionID'] ?? '').trim();
    const pluginKey = String(body['pluginKey'] ?? '').trim();
    const revision = String(body['revision'] ?? '').trim();
    if (id === '' || pluginKey === '') {
      return reply.code(400).send({
        error: { code: 'invalid_request', message: 'executionID and pluginKey are required.' }
      });
    }
    await pool.query(
      `INSERT INTO agent_execution_plugin_pins (agent_execution_id, plugin_key, revision)
       VALUES ($1, $2, $3)
       ON CONFLICT (agent_execution_id, plugin_key) DO UPDATE SET revision = EXCLUDED.revision, pinned_at = now()`,
      [id, pluginKey, revision]
    );
    const pins = await pool.query<QueryResultRow>(
      `SELECT * FROM agent_execution_plugin_pins WHERE agent_execution_id = $1`,
      [id]
    );
    return reply.send({
      executionId: id,
      plugins: pins.rows.map((pin) => ({
        key: pin['plugin_key'],
        revision: pin['revision'],
        pinnedAt: new Date(String(pin['pinned_at'])).toISOString()
      }))
    });
  });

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
