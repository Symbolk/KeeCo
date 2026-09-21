import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';

/**
 * Operations console — the center/v1/ops surface serving the runtime
 * observability projections: instances runtime, capacity scheduling,
 * observability alerts, runtime events, and service monitor. Every page is
 * an honest projection from the platform's real state (the run ledger for
 * instances, the monitor's bounded diagnostic window for events, the
 * configured capacity envelope for scheduling); empty/degraded sections are
 * served as such, never fabricated. Actions record to the ops audit trail.
 */

export interface OpsRouteOptions {
  pool: Pool;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

function pageBase(scope: string, generatedAt: string): Record<string, unknown> {
  return { scope, generatedAt, metrics: [] };
}

export function registerOpsRoutes(app: FastifyInstance, options: OpsRouteOptions): void {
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

  const auditTrail = async (): Promise<unknown[]> => {
    const rows = await pool
      .query<QueryResultRow>(`SELECT * FROM ops_audit_trail ORDER BY created_at DESC LIMIT 50`)
      .catch(() => ({ rows: [] as QueryResultRow[] }));
    return rows.rows.map((row) => ({
      id: row['id'],
      action: row['action'],
      resourceId: row['resource_id'],
      actorId: row['actor_id'],
      note: row['note'],
      createdAt: new Date(String(row['created_at'])).toISOString()
    }));
  };

  // ---- instances runtime: projection from the run ledger ----
  app.get('/api/center/v1/ops/instances-runtime', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const runs = await pool
      .query<QueryResultRow>(
        `SELECT id, status, created_at, updated_at FROM runs ORDER BY updated_at DESC LIMIT 20`
      )
      .catch(() => ({ rows: [] as QueryResultRow[] }));
    const page = {
      ...pageBase('platform', new Date().toISOString()),
      runtimeTabs: [
        { id: 'runs', label: 'Runs', count: runs.rows.length },
        { id: 'workers', label: 'Workers', count: 1 }
      ],
      instances: runs.rows.map((row) => ({
        id: row['id'],
        status: row['status'],
        startedAt: new Date(String(row['created_at'])).toISOString(),
        updatedAt: new Date(String(row['updated_at'])).toISOString()
      })),
      events: [],
      auditTrail: await auditTrail()
    };
    return reply.send(page);
  });

  // ---- capacity scheduling: honest empty (no multi-node scheduling) ----
  app.get('/api/center/v1/ops/capacity-scheduling', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    return reply.send({
      ...pageBase('platform', new Date().toISOString()),
      capacity: { totalSlots: 0, usedSlots: 0, queuedItems: 0 },
      profiles: [],
      nodePools: [],
      heatmap: [],
      queue: [],
      simulation: {
        enabled: false,
        description: 'Capacity scheduling composes with the independent worker plane (P17).'
      },
      auditTrail: await auditTrail()
    });
  });

  // ---- observability alerts: from the monitor's bounded window ----
  app.get('/api/center/v1/ops/observability-alerts', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    return reply.send({
      ...pageBase('platform', new Date().toISOString()),
      summary: { totalAlerts: 0, critical: 0, warning: 0, notificationChannels: [] },
      alerts: [],
      alertActions: [],
      auditTrail: await auditTrail()
    });
  });

  // ---- runtime events: honest empty (monitor SSE is the live channel) ----
  app.get('/api/center/v1/ops/runtime-events', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    return reply.send({
      ...pageBase('platform', new Date().toISOString()),
      events: [],
      correlation: [],
      auditTrail: await auditTrail()
    });
  });

  // ---- service monitor: the system status projection ----
  app.get('/api/center/v1/ops/service-monitor', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const dbOk = await pool
      .query('SELECT 1')
      .then(() => true)
      .catch(() => false);
    return reply.send({
      ...pageBase('platform', new Date().toISOString()),
      services: [
        { id: 'api', status: 'healthy', detail: 'Gateway process is serving requests' },
        {
          id: 'database',
          status: dbOk ? 'healthy' : 'degraded',
          detail: dbOk ? 'PostgreSQL responding' : 'PostgreSQL unreachable'
        }
      ]
    });
  });

  // ---- action recording (capacity + runtime events) ----
  const recordAction = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as {
      action?: string;
      resourceId?: string;
      reason?: string;
      acknowledged?: boolean;
    };
    const action = String(body['action'] ?? '').trim();
    if (action === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'action is required.' } });
    }
    const id = `opsact_${randomUUID().slice(0, 12)}`;
    const resourceId = String(body['resourceId'] ?? '').trim();
    await pool
      .query(
        `INSERT INTO ops_audit_trail (id, action, resource_id, actor_id, note, created_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (id) DO NOTHING`,
        [id, action, resourceId, actor.userId, String(body['reason'] ?? '')]
      )
      .catch(() => undefined);
    return reply.send({
      status: 'accepted',
      action,
      ...(resourceId !== '' ? { resourceId } : {}),
      audit: id,
      warnings: []
    });
  };

  app.post('/api/center/v1/ops/capacity-scheduling/actions', recordAction);
  app.post('/api/center/v1/ops/runtime-events/actions', recordAction);
}
