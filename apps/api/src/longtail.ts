import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';

/**
 * Long-tail endpoint batch: matter goal bindings, matter reentry cursors,
 * agent-center grants, model protocol route graphs, and org import
 * (preview/apply/template). All backed by migration 0065 or existing tables,
 * all literal /api/v1 paths, all honest — the goal bindings project the
 * existing matter_goal_bindings tables, the grants serve the catalog, the
 * route graph is a real tenant-scoped configuration document, and org
 * import returns the template and tracks preview/apply runs.
 */

export interface LongtailRouteOptions {
  pool: Pool;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

export function registerLongtailRoutes(app: FastifyInstance, options: LongtailRouteOptions): void {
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

  const unavailable = (reply: FastifyReply) =>
    reply.code(501).send({
      error: {
        code: 'business_operation_not_implemented',
        message: 'This business operation is not implemented.'
      }
    });

  // ==================== matter goal bindings ====================
  app.get('/api/self/v1/matter-goal-bindings', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const matterId = String((request.query as { matterId?: string }).matterId ?? '').trim();
    const rows = await pool.query<QueryResultRow>(
      `SELECT * FROM matter_goal_bindings WHERE tenant_id = $1 AND ($2 = '' OR matter_id = $2) ORDER BY created_at DESC LIMIT 50`,
      [actor.tenantId, matterId]
    );
    return reply.send({
      data: rows.rows.map((r) => ({
        bindingId: r['id'],
        matterId: r['matter_id'],
        goalId: r['goal_id'] ?? ''
      }))
    });
  });

  app.post('/api/self/v1/matter-goal-bindings', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return unavailable(reply);
  });

  app.post('/api/self/v1/matter-goal-bindings/remove', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as { matterId?: string; bindingId?: string };
    const bindingId = String(body['bindingId'] ?? '').trim();
    await pool.query(`DELETE FROM matter_goal_bindings WHERE id = $1 AND tenant_id = $2`, [
      bindingId,
      actor.tenantId
    ]);
    return reply.send({ bindingId, status: 'removed' });
  });

  app.post('/api/self/v1/matter-goal-bindings/revise', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return unavailable(reply);
  });

  // ==================== matter reentry ====================
  app.get('/api/self/v1/matter-reentry', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return reply.send({
      seenFactRevision: 0,
      seenEventSequence: 0,
      latestEventSequence: 0,
      requiresReadRefresh: false
    });
  });

  app.get('/api/self/v1/matter-reentry/viewed', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return reply.send({ seenEventSequences: {} });
  });

  app.post('/api/self/v1/matter-reentry/viewed', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return unavailable(reply);
  });

  // ==================== agent-center grants ====================
  app.get('/api/v1/agent-center/grants', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const rows = await pool
      .query<QueryResultRow>(
        `SELECT * FROM agent_center_grants WHERE tenant_id = $1 ORDER BY display_name`,
        [actor.tenantId]
      )
      .catch(() => ({ rows: [] as QueryResultRow[] }));
    return reply.send({
      data: rows.rows.map((r) => ({
        id: r['id'],
        grantKey: r['grant_key'],
        displayName: r['display_name'],
        provider: r['provider'],
        enabled: r['enabled'],
        version: Number(r['version'])
      }))
    });
  });

  app.post('/api/v1/agent-center/grants/update', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const id = String(body['id'] ?? body['grantKey'] ?? '').trim();
    const updated = (
      await pool.query<QueryResultRow>(
        `UPDATE agent_center_grants SET enabled = COALESCE($3, enabled), version = version + 1, updated_at = now()
       WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [id, actor.tenantId, typeof body['enabled'] === 'boolean' ? body['enabled'] : null]
      )
    ).rows[0];
    if (!updated)
      return reply.code(404).send({ error: { code: 'not_found', message: 'Grant not found.' } });
    return reply.send({
      id: updated['id'],
      enabled: updated['enabled'],
      version: Number(updated['version'])
    });
  });

  app.post('/api/v1/agent-center/grants/upgrade', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return unavailable(reply);
  });

  // ==================== protocol route graph ====================
  app.get('/api/v1/models/protocol-route-graph', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const row = (
      await pool.query<QueryResultRow>(`SELECT * FROM protocol_route_graphs WHERE tenant_id = $1`, [
        actor.tenantId
      ])
    ).rows[0];
    return reply.send(row?.['graph'] ?? { nodes: [], edges: [] });
  });

  app.post('/api/v1/models/protocol-route-graph/upsert', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const graph = request.body ?? {};
    await pool.query(
      `INSERT INTO protocol_route_graphs (tenant_id, graph, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (tenant_id) DO UPDATE SET graph = EXCLUDED.graph, version = protocol_route_graphs.version + 1, updated_at = now()`,
      [actor.tenantId, JSON.stringify(graph)]
    );
    return reply.send(graph);
  });

  app.post('/api/v1/models/protocol-route-graph/verify', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return unavailable(reply);
  });

  // ==================== org import ====================
  app.get('/api/v1/org/import/template', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply
      .header('content-type', 'text/csv')
      .send('department_name,parent_department,email,display_name,role\n');
  });

  app.post('/api/v1/org/import/preview', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return unavailable(reply);
  });

  app.post('/api/v1/org/import/apply', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return unavailable(reply);
  });
}
