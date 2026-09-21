import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';

/**
 * Agent conversations — the user's chat sessions with agents (list, create,
 * detail, update, send message, delete) plus the agent runtime config read.
 * Backed by migration 0064; all literal /api/v1 paths.
 */

export interface AgentConvRouteOptions {
  pool: Pool;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

function convWire(row: QueryResultRow): Record<string, unknown> {
  return {
    id: row['id'],
    tenantId: row['tenant_id'],
    userId: row['user_id'],
    agentId: row['agent_id'],
    agentName: row['agent_name'],
    modelId: row['model_id'],
    modelName: row['model_name'],
    title: row['title'],
    lastMessage: row['last_message'],
    messageCount: Number(row['message_count']),
    pinned: row['pinned'],
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

export function registerAgentConvRoutes(
  app: FastifyInstance,
  options: AgentConvRouteOptions
): void {
  const { pool, resolveActor } = options;

  const requireActor = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<{ tenantId: string; userId: string } | null> => {
    const actor = resolveActor(request);
    if (!actor) {
      reply.code(401).send({
        error: { code: 'authentication_required', message: 'Authentication is required.' }
      });
      return null;
    }
    return actor;
  };

  app.get('/api/self/v1/agent/runtime-config', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return reply.send({ defaultModel: '', streamingEnabled: true, maxTokens: 4096 });
  });

  app.post('/api/self/v1/agent/conversations/list', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const rows = await pool.query<QueryResultRow>(
      `SELECT * FROM agent_conversations WHERE tenant_id = $1 AND user_id = $2 ORDER BY updated_at DESC LIMIT 50`,
      [actor.tenantId, actor.userId]
    );
    return reply.send({ data: rows.rows.map(convWire) });
  });

  app.post('/api/self/v1/agent/conversations', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const id = `conv_${randomUUID().slice(0, 16)}`;
    const inserted = (
      await pool.query<QueryResultRow>(
        `INSERT INTO agent_conversations (id, tenant_id, user_id, agent_id, agent_name, model_id, model_name, title)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [
          id,
          actor.tenantId,
          actor.userId,
          String(body['agentId'] ?? ''),
          String(body['agentName'] ?? ''),
          String(body['modelId'] ?? ''),
          String(body['modelName'] ?? ''),
          String(body['title'] ?? 'New Conversation')
        ]
      )
    ).rows[0]!;
    return reply.code(201).send({ ...convWire(inserted), messages: [] });
  });

  app.get('/api/self/v1/agent/conversations/detail', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM agent_conversations WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
        [id, actor.tenantId, actor.userId]
      )
    ).rows[0];
    if (!row)
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Conversation not found.' } });
    const messages = await pool.query<QueryResultRow>(
      `SELECT * FROM agent_conversation_messages WHERE conversation_id = $1 ORDER BY created_at ASC LIMIT 100`,
      [id]
    );
    return reply.send({
      ...convWire(row),
      messages: messages.rows.map((m) => ({
        id: m['id'],
        role: m['role'],
        content: m['content'],
        createdAt: new Date(String(m['created_at'])).toISOString()
      }))
    });
  });

  app.post('/api/self/v1/agent/conversations/update', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    const body = (request.body ?? {}) as Record<string, unknown>;
    const updated = (
      await pool.query<QueryResultRow>(
        `UPDATE agent_conversations SET
         title = COALESCE(NULLIF($3, ''), title),
         pinned = COALESCE($4, pinned),
         updated_at = now()
       WHERE id = $1 AND tenant_id = $2 AND user_id = $5 RETURNING *`,
        [
          id,
          actor.tenantId,
          typeof body['title'] === 'string' ? body['title'] : '',
          typeof body['pinned'] === 'boolean' ? body['pinned'] : null,
          actor.userId
        ]
      )
    ).rows[0];
    if (!updated)
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Conversation not found.' } });
    return reply.send(convWire(updated));
  });

  app.post('/api/self/v1/agent/conversations/messages', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    const body = (request.body ?? {}) as { content?: string };
    const conv = (
      await pool.query<QueryResultRow>(
        `SELECT * FROM agent_conversations WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
        [id, actor.tenantId, actor.userId]
      )
    ).rows[0];
    if (!conv)
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Conversation not found.' } });
    const msgId = `msg_${randomUUID().slice(0, 16)}`;
    const content = String(body['content'] ?? '');
    const inserted = (
      await pool.query<QueryResultRow>(
        `INSERT INTO agent_conversation_messages (id, conversation_id, role, content)
       VALUES ($1, $2, 'user', $3) RETURNING *`,
        [msgId, id, content]
      )
    ).rows[0]!;
    await pool.query(
      `UPDATE agent_conversations SET last_message = $2, message_count = message_count + 1, updated_at = now() WHERE id = $1`,
      [id, content.slice(0, 200)]
    );
    return reply.code(201).send({
      id: inserted['id'],
      role: inserted['role'],
      content: inserted['content'],
      createdAt: new Date(String(inserted['created_at'])).toISOString()
    });
  });

  app.post('/api/self/v1/agent/conversations/delete', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    const result = await pool.query(
      `DELETE FROM agent_conversations WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
      [id, actor.tenantId, actor.userId]
    );
    if (result.rowCount === 0) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Conversation not found.' } });
    }
    return reply.send({ id, status: 'deleted' });
  });

  // ---- model specs (center surface) ----
  const specWire = (row: QueryResultRow): Record<string, unknown> => ({
    id: row['id'],
    vendor: row['vendor'],
    publisher: row['publisher'],
    officialName: row['official_name'],
    baseModelName: row['base_model_name'],
    displayName: row['display_name'],
    protocolCapabilities: row['protocol_capabilities'],
    inputModes: row['input_modes'],
    outputModes: row['output_modes'],
    contextWindow: Number(row['context_window']),
    maxOutput: Number(row['max_output']),
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  });

  app.get('/api/center/v1/model-specs', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const rows = await pool.query<QueryResultRow>(
      `SELECT * FROM model_specs WHERE tenant_id IN ('', $1) ORDER BY display_name`,
      [actor.tenantId]
    );
    return reply.send({ data: rows.rows.map(specWire) });
  });

  app.post('/api/center/v1/model-specs', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const baseName = String(body['baseModelName'] ?? '').trim();
    if (baseName === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'baseModelName is required.' } });
    }
    const id = `spec_${baseName.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 40)}`;
    const inserted = (
      await pool.query<QueryResultRow>(
        `INSERT INTO model_specs (id, tenant_id, vendor, publisher, official_name, base_model_name, display_name, context_window, max_output)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET updated_at = now()
       RETURNING *`,
        [
          id,
          actor.tenantId,
          String(body['vendor'] ?? ''),
          String(body['publisher'] ?? ''),
          String(body['officialName'] ?? ''),
          baseName,
          String(body['displayName'] ?? baseName),
          Number(body['contextWindow'] ?? 0),
          Number(body['maxOutput'] ?? 0)
        ]
      )
    ).rows[0]!;
    return reply.code(201).send(specWire(inserted));
  });

  app.post('/api/center/v1/model-specs/update', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    const body = (request.body ?? {}) as Record<string, unknown>;
    const updated = (
      await pool.query<QueryResultRow>(
        `UPDATE model_specs SET
         vendor = COALESCE(NULLIF($3, ''), vendor),
         publisher = COALESCE(NULLIF($4, ''), publisher),
         display_name = COALESCE(NULLIF($5, ''), display_name),
         context_window = COALESCE($6, context_window),
         max_output = COALESCE($7, max_output),
         updated_at = now()
       WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [
          id,
          actor.tenantId,
          String(body['vendor'] ?? ''),
          String(body['publisher'] ?? ''),
          String(body['displayName'] ?? ''),
          typeof body['contextWindow'] === 'number' ? body['contextWindow'] : null,
          typeof body['maxOutput'] === 'number' ? body['maxOutput'] : null
        ]
      )
    ).rows[0];
    if (!updated)
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Model spec not found.' } });
    return reply.send(specWire(updated));
  });

  app.post('/api/center/v1/model-specs/delete', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    const result = await pool.query(`DELETE FROM model_specs WHERE id = $1 AND tenant_id = $2`, [
      id,
      actor.tenantId
    ]);
    if (result.rowCount === 0) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'Model spec not found.' } });
    }
    return reply.send({ id, status: 'deleted' });
  });
}
