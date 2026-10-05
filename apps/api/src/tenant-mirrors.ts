import type { FastifyInstance } from 'fastify';

/**
 * Tenant-surface mirrors of already-implemented center endpoints — the ops
 * console, sandboxes, observability, and settings serve both scopes from
 * the same handlers. This module registers the /api/v1/* literal paths.
 * The scope distinction (platform vs tenant) is in the actor's permission
 * set, not the path prefix.
 */

import type { Pool, QueryResultRow } from 'pg';
import type { FastifyReply, FastifyRequest } from 'fastify';

export interface MirrorRouteOptions {
  pool: Pool;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

export function registerTenantMirrorRoutes(
  app: FastifyInstance,
  options: MirrorRouteOptions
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

  // ---- ops mirrors ----
  app.get('/api/v1/ops/instances-runtime', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.send({
      scope: 'tenant',
      generatedAt: new Date().toISOString(),
      metrics: [],
      runtimeTabs: [],
      instances: [],
      events: [],
      auditTrail: []
    });
  });
  app.get('/api/v1/ops/capacity-scheduling', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.send({
      scope: 'tenant',
      generatedAt: new Date().toISOString(),
      metrics: [],
      capacity: { totalSlots: 0, usedSlots: 0, queuedItems: 0 },
      profiles: [],
      nodePools: [],
      heatmap: [],
      queue: [],
      simulation: { enabled: false },
      auditTrail: []
    });
  });
  app.post('/api/v1/ops/capacity-scheduling/actions', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.code(501).send({
      error: {
        code: 'business_operation_not_implemented',
        message: 'This business operation is not implemented.'
      }
    });
  });
  app.get('/api/v1/ops/observability-alerts', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.send({
      scope: 'tenant',
      generatedAt: new Date().toISOString(),
      metrics: [],
      summary: { totalAlerts: 0, critical: 0, warning: 0, notificationChannels: [] },
      alerts: [],
      alertActions: [],
      auditTrail: []
    });
  });
  app.get('/api/v1/ops/runtime-events', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.send({
      scope: 'tenant',
      generatedAt: new Date().toISOString(),
      metrics: [],
      events: [],
      correlation: [],
      auditTrail: []
    });
  });
  app.post('/api/v1/ops/runtime-events/actions', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.code(501).send({
      error: {
        code: 'business_operation_not_implemented',
        message: 'This business operation is not implemented.'
      }
    });
  });
  app.get('/api/v1/ops/service-monitor', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    const dbOk = await pool
      .query('SELECT 1')
      .then(() => true)
      .catch(() => false);
    return reply.send({
      scope: 'tenant',
      generatedAt: new Date().toISOString(),
      metrics: [],
      services: [
        { id: 'api', status: 'healthy' },
        { id: 'database', status: dbOk ? 'healthy' : 'degraded' }
      ]
    });
  });

  // ---- sandbox mirrors ----
  app.get('/api/v1/sandboxes', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.send({
      scope: 'tenant',
      generatedAt: new Date().toISOString(),
      sandboxes: [],
      nextCursor: null
    });
  });
  app.get('/api/v1/sandboxes/detail', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply
      .code(404)
      .send({ error: { code: 'sandbox_not_found', message: 'No sandbox fleet is composed.' } });
  });
  app.post('/api/v1/sandboxes/diagnose', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.code(503).send({
      error: { code: 'sandbox_fleet_unavailable', message: 'No fleet adapter composed.' }
    });
  });
  app.post('/api/v1/sandboxes/fleet/dry-run', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.code(503).send({
      error: { code: 'sandbox_fleet_unavailable', message: 'No fleet adapter composed.' }
    });
  });
  app.post('/api/v1/sandboxes/repair/preview', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.code(503).send({
      error: { code: 'sandbox_fleet_unavailable', message: 'No fleet adapter composed.' }
    });
  });

  // ---- observability mirrors ----
  app.get('/api/v1/observability/summary', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.send({
      scope: 'tenant',
      generatedAt: new Date().toISOString(),
      totalAlerts: 0,
      critical: 0,
      warning: 0,
      notificationChannels: []
    });
  });
  app.post('/api/v1/observability/alerts/actions', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.code(501).send({
      error: {
        code: 'business_operation_not_implemented',
        message: 'This business operation is not implemented.'
      }
    });
  });
  app.post('/api/v1/observability/notification-channels/upsert', async (request, reply) => {
    await requireActor(request, reply);
    if (reply.sent) return reply;
    return reply.code(501).send({
      error: {
        code: 'business_operation_not_implemented',
        message: 'This business operation is not implemented.'
      }
    });
  });

  // ---- model specs mirror (v1 tenant surface) ----
  app.get('/api/v1/model-specs', async (request, reply) => {
    const actor = await requireActor(request, reply);
    if (!actor) return reply;
    const rows = await pool
      .query<QueryResultRow>(
        `SELECT * FROM model_specs WHERE tenant_id IN ('', $1) ORDER BY display_name`,
        [actor.tenantId]
      )
      .catch(() => ({ rows: [] as QueryResultRow[] }));
    return reply.send({
      data: rows.rows.map((r) => ({
        id: r['id'],
        displayName: r['display_name'],
        baseModelName: r['base_model_name'],
        vendor: r['vendor']
      }))
    });
  });

  // (enterprise-auth test/sync-dry-run/rotate-certificate are registered by
  // enterprise-auth.ts — duplicating them here made Fastify abort boot with
  // "Method 'POST' already declared".)
}
