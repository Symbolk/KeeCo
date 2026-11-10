import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';

const querySchema = z.object({
  tenantId: z.string().trim().max(128).optional(),
  id: z.string().trim().max(128).optional(),
  action: z.string().trim().max(160).optional(),
  resourceType: z.string().trim().max(160).optional(),
  resourceId: z.string().trim().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0)
});
type Actor = { tenantId: string; userId: string };

/** Identity/authorization events only. Raw payloads and request metadata may
 * contain credentials or personal data and are deliberately not projected. */
export function registerAdminAuditRoutes(
  app: FastifyInstance,
  options: {
    pool: Pool;
    resolveActor: (request: FastifyRequest) => Actor | null;
    authorize: (actor: Actor, permission: string) => Promise<boolean>;
    authorizePlatform?: (actor: Actor, permission: string) => Promise<boolean>;
  }
) {
  const handler =
    (scope: 'tenant' | 'platform') => async (request: FastifyRequest, reply: FastifyReply) => {
      const actor = options.resolveActor(request);
      if (!actor)
        return reply
          .code(401)
          .send({ error: { code: 'authentication_required', message: '请先登录' } });
      const allowed =
        scope === 'tenant'
          ? await options.authorize(actor, 'audit.view')
          : await options.authorizePlatform?.(actor, 'platform.audit.view');
      if (!allowed)
        return reply.code(403).send({ error: { code: 'forbidden', message: '无权查看审计记录' } });
      const parsed = querySchema.safeParse(request.query);
      if (!parsed.success)
        return reply
          .code(400)
          .send({ error: { code: 'audit_query_invalid', message: '审计查询条件无效' } });
      const query = parsed.data;
      try {
        const result = await options.pool.query<{
          id: string;
          tenant_id: string;
          actor_id: string | null;
          action: string;
          resource_type: string;
          resource_id: string;
          created_at: Date;
        }>(
          `SELECT id::text,tenant_id,coalesce(actor_subject_id,actor_user_id) AS actor_id,
             action,resource_type,resource_id,created_at
           FROM identity_audit_log
           WHERE ($1::text IS NULL OR tenant_id=$1)
             AND ($2::text IS NULL OR id::text=$2)
             AND ($3::text IS NULL OR action=$3)
             AND ($4::text IS NULL OR resource_type=$4)
             AND ($5::text IS NULL OR resource_id=$5)
           ORDER BY created_at DESC,id DESC LIMIT $6 OFFSET $7`,
          [
            scope === 'tenant' ? actor.tenantId : (query.tenantId ?? null),
            query.id ?? null,
            query.action ?? null,
            query.resourceType ?? null,
            query.resourceId ?? null,
            query.limit + 1,
            query.offset
          ]
        );
        return {
          data: result.rows.slice(0, query.limit).map((row) => ({
            id: row.id,
            tenantId: row.tenant_id,
            actorId: row.actor_id ?? undefined,
            action: row.action,
            resourceType: row.resource_type,
            resourceId: row.resource_id,
            createdAt: row.created_at.toISOString()
          })),
          hasMore: result.rows.length > query.limit,
          source: 'identity-authorization'
        };
      } catch (error) {
        request.log.error({ err: error }, 'identity audit query failed');
        return reply
          .code(503)
          .send({ error: { code: 'audit_unavailable', message: '审计记录暂不可用' } });
      }
    };
  app.get('/api/v1/audit', handler('tenant'));
  app.get('/api/center/v1/audit', handler('platform'));
}
