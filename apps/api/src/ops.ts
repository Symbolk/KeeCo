import { hostname, availableParallelism, totalmem, freemem, release, uptime } from 'node:os';
import { newEntityId } from '@keeco/ids';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';

/** Legacy operations projections. Only persisted ledger/audit facts are returned.
 * Recording an action does not dispatch it or prove execution. */

export interface OpsRouteOptions {
  pool: Pool;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

function pageBase(scope: string, generatedAt: string): Record<string, unknown> {
  return { scope, generatedAt, metrics: [] };
}

class OpsStoreUnavailable extends Error {}

function withStoreErrors(
  handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>
) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      return await handler(request, reply);
    } catch (error) {
      if (!(error instanceof OpsStoreUnavailable)) throw error;
      return reply.code(503).send({
        error: {
          code: 'ops_store_unavailable',
          message: 'Operations data is temporarily unavailable.'
        }
      });
    }
  };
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

  const query = async (sql: string, values: unknown[] = []) => {
    try {
      return await pool.query<QueryResultRow>(sql, values);
    } catch {
      throw new OpsStoreUnavailable();
    }
  };

  const auditTrail = async (): Promise<unknown[]> => {
    const rows = await query(`SELECT * FROM ops_audit_trail ORDER BY created_at DESC LIMIT 50`);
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
  app.get(
    '/api/center/v1/ops/instances-runtime',
    withStoreErrors(async (request, reply) => {
      const actor = await requirePermission(request, 'workspace.access', reply);
      if (!actor) return reply;
      const runs = await query(
        `SELECT id, status, created_at, updated_at FROM agent_runs ORDER BY updated_at DESC LIMIT 20`
      );
      const page = {
        ...pageBase('platform', new Date().toISOString()),
        runtimeTabs: [{ key: 'runs', label: 'Runs', count: runs.rows.length }],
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
    })
  );

  // These legacy capabilities have no assembled data provider or executor.
  // Do not represent absence of an implementation as a healthy empty system.
  const unavailable = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    return reply.code(501).send({
      error: {
        code: 'capability_unavailable',
        message: 'This operations capability is not available.'
      }
    });
  };
  app.get('/api/center/v1/ops/capacity-scheduling', unavailable);
  app.get('/api/center/v1/ops/observability-alerts', unavailable);
  app.get('/api/center/v1/ops/runtime-events', unavailable);

  // ---- service monitor: the system status projection ----
  app.get('/api/center/v1/ops/service-monitor', async (request, reply) => {
    const actor = await requirePermission(request, 'tenant.manage', reply);
    if (!actor) return reply;
    const database = await pool
      .query(
        "SELECT current_setting('server_version') AS version, pg_postmaster_start_time() AS started_at"
      )
      .then((result) => result.rows[0])
      .catch(() => undefined);
    const now = new Date();
    const name = hostname();
    return reply.code(database ? 200 : 503).send({
      ...pageBase('platform', now.toISOString()),
      node: { name },
      monitoring: { available: false, reason: '当前节点未接入历史指标采集。' },
      services: [
        {
          id: 'host',
          name,
          status: 'healthy',
          type: '节点',
          fields: {
            主机名: name,
            操作系统: process.platform,
            内核版本: release(),
            '可用 CPU 核心': availableParallelism(),
            系统内存: Math.round(totalmem() / 1048576) + ' MiB',
            可用内存: Math.round(freemem() / 1048576) + ' MiB',
            启动时长: Math.floor(uptime() / 60) + ' 分钟'
          }
        },
        {
          id: 'api',
          name: 'KeeCo API',
          status: 'healthy',
          detail: 'Gateway process is serving requests',
          type: '进程',
          fields: {
            运行时: process.version,
            '进程 ID': process.pid,
            运行时长: Math.floor(process.uptime() / 60) + ' 分钟',
            常驻内存: Math.round(process.memoryUsage.rss() / 1048576) + ' MiB'
          }
        },
        {
          id: 'database',
          name: 'PostgreSQL',
          status: database ? 'healthy' : 'degraded',
          detail: database ? 'PostgreSQL responding' : 'PostgreSQL unreachable',
          type: '数据库',
          fields: database
            ? { 版本: database.version, 启动时间: database.started_at.toISOString() }
            : {}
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
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    if (
      action === '' ||
      action.length > 256 ||
      (body.resourceId !== undefined &&
        (typeof body.resourceId !== 'string' || body.resourceId.length > 256)) ||
      (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 4096))
    ) {
      return reply.code(400).send({
        error: {
          code: 'invalid_request',
          message: 'A bounded action, resourceId and reason are required.'
        }
      });
    }
    const id = newEntityId();
    const resourceId = String(body['resourceId'] ?? '').trim();
    const inserted = await query(
      `INSERT INTO ops_audit_trail (id, action, resource_id, actor_id, note, created_at)
       VALUES ($1, $2, $3, $4, $5, now())
       RETURNING id`,
      [id, action, resourceId, actor.userId, String(body['reason'] ?? '')]
    );
    if (inserted.rows.length !== 1 || inserted.rows[0]?.id !== id) throw new OpsStoreUnavailable();
    return reply.send({
      status: 'recorded',
      action,
      ...(resourceId !== '' ? { resourceId } : {}),
      audit: id,
      warnings: ['Action recorded only; no operation was dispatched.']
    });
  };

  app.post('/api/center/v1/ops/capacity-scheduling/actions', withStoreErrors(recordAction));
  app.post('/api/center/v1/ops/runtime-events/actions', withStoreErrors(recordAction));
}
