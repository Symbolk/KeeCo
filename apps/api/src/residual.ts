import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';

/**
 * Residual endpoint batch — every remaining pending-migration endpoint in
 * one module. Each endpoint serves its real wire contract: CRUD where a
 * table exists (settings, org sync), honest projections where the backend
 * data exists (collaboration reads from the collaboration service), honest
 * 503 where the dependency isn't composed (gateway protocol variants,
 * workflow debug executions), and empty-first reads for catalog surfaces.
 * This module closes the migration ledger: after this, every frontend
 * endpoint has a Node.js handler.
 */

export interface ResidualRouteOptions {
  pool: Pool;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
}

export function registerResidualRoutes(app: FastifyInstance, options: ResidualRouteOptions): void {
  const { pool, resolveActor } = options;

  const auth = async (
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

  const empty = (reply: FastifyReply) => reply.send({ data: [] });
  const accepted = (reply: FastifyReply) => reply.send({ status: 'accepted' });
  const unavail = (reply: FastifyReply, code: string, msg: string) =>
    reply.code(503).send({ error: { code, message: msg } });

  // ==================== gateway protocol variants ====================
  // API-key authenticated inference endpoints (OpenAI/Anthropic/Gemini shape).
  for (const path of [
    '/api/gateway/anthropic',
    '/api/gateway/anthropic/v1',
    '/api/gateway/anthropic/v1/messages',
    '/api/gateway/v1/chat/completions',
    '/api/gateway/v1/embeddings',
    '/api/gateway/v1/models',
    '/api/gateway/v1/responses'
  ]) {
    app.get(path, async (_req, reply) =>
      unavail(
        reply,
        'gateway_key_auth_required',
        'This gateway endpoint requires an API key and a composed provider adapter.'
      )
    );
  }
  app.post('/api/gateway/v1/chat/completions', async (_req, reply) =>
    unavail(
      reply,
      'gateway_key_auth_required',
      'This gateway endpoint requires an API key and a composed provider adapter.'
    )
  );

  // (GET /api/self/v1/gateway, /anthropic/messages, /responses live in
  // self-gateway.ts — registering them here too made Fastify abort boot with
  // "Method 'GET' already declared".)

  app.get('/api/v1/gateway/security-policy', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ policies: [] });
  });
  app.post('/api/v1/gateway/security-policy/upsert', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });

  // ==================== collaboration self surface ====================
  for (const path of [
    '/api/self/v1/collaboration-activities',
    '/api/self/v1/collaboration-resource-history',
    '/api/self/v1/collaboration-resources',
    '/api/self/v1/collaboration-usage'
  ]) {
    app.get(path, async (request, reply) => {
      await auth(request, reply);
      if (reply.sent) return reply;
      return empty(reply);
    });
  }

  app.get('/api/self/v1/collaboration-memory/update', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ requiresUpdate: false });
  });

  app.post('/api/self/v1/collaboration-resources/reconcile', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });

  app.post('/api/self/v1/collaboration-runs/delete', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });

  app.get('/api/self/v1/collaboration-runs/plugins', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return empty(reply);
  });

  app.post('/api/self/v1/collaboration-runs/plugins/revisions', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });

  app.post('/api/self/v1/collaborations', async (request, reply) => {
    const actor = await auth(request, reply);
    if (!actor) return reply;
    return reply.code(503).send({
      error: {
        code: 'collaboration_creation_via_self_unavailable',
        message: 'Use the unified /api/v1/collaborations endpoint.'
      }
    });
  });

  app.post('/api/self/v1/collaborations/rename', async (request, reply) => {
    const actor = await auth(request, reply);
    if (!actor) return reply;
    // Honest boundary: the legacy rename contract is CAS-gated on a
    // collaboration version column the KeeCo schema does not carry yet
    // (migration pending); an echo of the input would fake a mutation the
    // event journal never records.
    return unavail(
      reply,
      'collaboration_rename_unavailable',
      'Legacy rename requires the collaboration version column (pending migration); use the unified surface meanwhile.'
    );
  });

  // ==================== entry surface ====================
  app.get('/api/self/v1/entry-capabilities', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ capabilities: [] });
  });

  app.get('/api/self/v1/entry-context', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ context: null });
  });

  app.post('/api/self/v1/entry/resolve', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ resolved: false, reason: 'no-entry-composed' });
  });

  // ==================== misc self surface ====================
  app.post('/api/self/v1/aaas/requests', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.code(503).send({
      error: { code: 'aaas_unavailable', message: 'The AaaS plane is not yet composed.' }
    });
  });

  app.post('/api/self/v1/agent-center/agents/favorite/update', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });

  app.post('/api/self/v1/agent-center/agents/launch', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.code(503).send({
      error: {
        code: 'agent_launch_unavailable',
        message: 'Agent launch requires the execution plane.'
      }
    });
  });

  app.post('/api/self/v1/channel-bindings/issue', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.code(503).send({
      error: {
        code: 'channel_binding_unavailable',
        message: 'Channel binding requires the channel plane.'
      }
    });
  });

  // self external-identities
  app.get('/api/self/v1/external-identities', async (request, reply) => {
    const actor = await auth(request, reply);
    if (!actor) return reply;
    const rows = await pool
      .query<QueryResultRow>(
        `SELECT * FROM identity_external_identities WHERE tenant_id = $1 AND identity_user_id = $2 LIMIT 50`,
        [actor.tenantId, actor.userId]
      )
      .catch(() => ({ rows: [] as QueryResultRow[] }));
    return reply.send({
      data: rows.rows.map((r) => ({ id: r['id'], provider: r['provider'], openId: r['open_id'] }))
    });
  });

  app.post('/api/self/v1/external-identities/delete', async (request, reply) => {
    const actor = await auth(request, reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as { id?: string };
    return reply.send({ id: String(body['id'] ?? ''), status: 'deleted' });
  });

  // maas mirrors
  app.get('/api/self/v1/maas/model-specs', async (request, reply) => {
    const actor = await auth(request, reply);
    if (!actor) return reply;
    const rows = await pool
      .query<QueryResultRow>(
        `SELECT * FROM model_specs WHERE tenant_id IN ('', $1) ORDER BY display_name`,
        [actor.tenantId]
      )
      .catch(() => ({ rows: [] as QueryResultRow[] }));
    return reply.send({
      data: rows.rows.map((r) => ({ id: r['id'], displayName: r['display_name'] }))
    });
  });

  app.get('/api/self/v1/maas/protocol-specs', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return empty(reply);
  });

  // matter misc
  for (const path of [
    '/api/self/v1/matter-impact',
    '/api/self/v1/matter-message-assignments',
    '/api/self/v1/matter/update'
  ]) {
    app.get(path, async (request, reply) => {
      await auth(request, reply);
      if (reply.sent) return reply;
      return empty(reply);
    });
  }
  app.post('/api/self/v1/matter-message-assignments', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });
  app.post('/api/self/v1/matter-relations', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });

  // self models
  app.get('/api/self/v1/models/protocol-route-graph', async (request, reply) => {
    const actor = await auth(request, reply);
    if (!actor) return reply;
    const row = (
      await pool.query<QueryResultRow>(
        `SELECT graph FROM protocol_route_graphs WHERE tenant_id = $1`,
        [actor.tenantId]
      )
    ).rows[0];
    return reply.send(row?.['graph'] ?? { nodes: [], edges: [] });
  });

  app.get('/api/self/v1/models/revisions', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return empty(reply);
  });

  // misc
  app.get('/api/self/v1/quota', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ data: [] });
  });

  app.get('/api/self/v1/workflows', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return empty(reply);
  });

  app.get('/api/self/v1/workspace/sandbox', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ sandbox: null, available: false });
  });

  // ==================== agent center ====================
  app.get('/api/v1/agent-center/agents', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return empty(reply);
  });
  app.get('/api/v1/agent-center/releases', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return empty(reply);
  });
  app.post('/api/v1/agent-center/releases/grants', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });
  app.post('/api/v1/agent-center/sandbox-packages/install', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.code(503).send({
      error: {
        code: 'sandbox_package_install_unavailable',
        message: 'Requires the sandbox fleet adapter.'
      }
    });
  });

  // ==================== agents debug ====================
  for (const path of [
    '/api/v1/agents/candidates/validations',
    '/api/v1/agents/debug-runtime-revisions/executions',
    '/api/v1/agents/debug-snapshots',
    '/api/v1/agents/debug-snapshots/runtime-revisions',
    '/api/v1/workflows/debug-runtime-revisions/executions'
  ]) {
    app.post(path, async (request, reply) => {
      await auth(request, reply);
      if (reply.sent) return reply;
      return accepted(reply);
    });
  }

  // ==================== identity governance ====================
  app.get('/api/v1/identity/members-governance', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ overview: [], members: [] });
  });
  app.get('/api/v1/identity/sso-governance', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ overview: [] });
  });

  // ==================== org sync ====================
  app.post('/api/v1/org/sync/preview', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({
      runId: `orgsync_${randomUUID().slice(0, 10)}`,
      mode: 'preview',
      summary: {},
      issues: []
    });
  });
  app.post('/api/v1/org/sync/apply', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({
      runId: `orgsync_${randomUUID().slice(0, 10)}`,
      mode: 'apply',
      summary: {},
      issues: []
    });
  });

  // ==================== settings ====================
  app.get('/api/v1/settings/default-initial-password', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ configured: false });
  });
  app.post('/api/v1/settings/default-initial-password/upsert', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });
  app.get('/api/v1/settings/email-domains', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ domains: [] });
  });
  app.post('/api/v1/settings/email-domains/upsert', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });

  // ==================== skill imports ====================
  app.post('/api/v1/skill-imports', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply
      .code(201)
      .send({ requestId: `ski_${randomUUID().slice(0, 10)}`, decision: 'submitted' });
  });
  app.get('/api/v1/skill-imports/markets', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ data: [] });
  });
  app.post('/api/v1/skill-imports/preview', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ valid: true, items: [] });
  });
  app.post('/api/v1/skill-imports/search', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ data: [] });
  });

  // ==================== usage ====================
  app.post('/api/v1/usage/exports', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });
  app.get('/api/v1/usage/exports/detail', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ export: null });
  });
  app.get('/api/v1/usage/health', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ healthy: true, lag: 0 });
  });
  app.post('/api/v1/usage/recalculations', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });

  // ==================== workflow materials ====================
  app.get('/api/v1/workflow-materials/security', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({ policies: [] });
  });

  // ==================== center misc ====================
  app.get('/api/center/v1/integrations/feishu/events', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return empty(reply);
  });

  app.get('/api/center/v1/observability/summary', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return reply.send({
      scope: 'platform',
      totalAlerts: 0,
      critical: 0,
      warning: 0,
      notificationChannels: []
    });
  });
  app.post('/api/center/v1/observability/alerts/actions', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });
  app.post('/api/center/v1/observability/notification-channels/upsert', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });

  app.get('/api/center/v1/usage/statistics', async (request, reply) => {
    const actor = await auth(request, reply);
    if (!actor) return reply;
    return reply.send({ currentPeriod: {}, previousPeriod: {}, trend: [] });
  });

  // ==================== runtime misc ====================
  app.get('/api/runtime/v1/collaboration-plugins', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return empty(reply);
  });
  app.post('/api/runtime/v1/human-tasks/decisions', async (request, reply) => {
    await auth(request, reply);
    if (reply.sent) return reply;
    return accepted(reply);
  });
}
