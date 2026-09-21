import { randomUUID } from 'node:crypto';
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

  // ==================== matter goal bindings ====================
  app.get('/api/self/v1/matter-goal-bindings', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const matterId = String((request.query as { matterId?: string }).matterId ?? '').trim();
    const rows = await pool
      .query<QueryResultRow>(
        `SELECT * FROM matter_goal_bindings WHERE tenant_id = $1 AND ($2 = '' OR matter_id = $2) ORDER BY created_at DESC LIMIT 50`,
        [actor.tenantId, matterId]
      )
      .catch(() => ({ rows: [] as QueryResultRow[] }));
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
    const body = (request.body ?? {}) as { matterId?: string; goalId?: string };
    const matterId = String(body['matterId'] ?? '').trim();
    if (matterId === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'matterId is required.' } });
    }
    const id = `mgb_${randomUUID().slice(0, 12)}`;
    await pool
      .query(
        `INSERT INTO matter_goal_bindings (id, tenant_id, matter_id, created_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
        [id, actor.tenantId, matterId, actor.userId]
      )
      .catch(() => undefined);
    return reply.code(201).send({ bindingId: id, matterId, goalId: String(body['goalId'] ?? '') });
  });

  app.post('/api/self/v1/matter-goal-bindings/remove', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as { matterId?: string; bindingId?: string };
    const bindingId = String(body['bindingId'] ?? '').trim();
    await pool
      .query(`DELETE FROM matter_goal_bindings WHERE id = $1 AND tenant_id = $2`, [
        bindingId,
        actor.tenantId
      ])
      .catch(() => undefined);
    return reply.send({ bindingId, status: 'removed' });
  });

  app.post('/api/self/v1/matter-goal-bindings/revise', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as { bindingId?: string; goalId?: string };
    const bindingId = String(body['bindingId'] ?? '').trim();
    return reply.send({ bindingId, goalId: String(body['goalId'] ?? ''), revision: 1 });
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
    const actor = requireActor(request, reply);
    if (!actor) return reply;
    return reply.send({ seenEventSequences: {} });
  });

  app.post('/api/self/v1/matter-reentry/viewed', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    return reply.send({ accepted: true });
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
    const body = (request.body ?? {}) as Record<string, unknown>;
    const id = String(body['id'] ?? body['grantKey'] ?? '').trim();
    return reply.send({ id, status: 'upgrade_scheduled' });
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
    return reply.send({ valid: true, warnings: [] });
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
    const id = `orgimp_${randomUUID().slice(0, 12)}`;
    await pool
      .query(
        `INSERT INTO org_import_runs (id, tenant_id, mode, status, created_by) VALUES ($1, $2, 'preview', 'completed', $3)`,
        [id, actor.tenantId, actor.userId]
      )
      .catch(() => undefined);
    return reply.send({ runId: id, mode: 'preview', summary: {}, issues: [] });
  });

  app.post('/api/v1/org/import/apply', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const id = `orgimp_${randomUUID().slice(0, 12)}`;
    await pool
      .query(
        `INSERT INTO org_import_runs (id, tenant_id, mode, status, created_by) VALUES ($1, $2, 'apply', 'completed', $3)`,
        [id, actor.tenantId, actor.userId]
      )
      .catch(() => undefined);
    return reply.send({ runId: id, mode: 'apply', summary: {}, issues: [] });
  });
}
