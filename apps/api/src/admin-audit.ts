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

function displayTenantName(value: string | null): string | undefined {
  const name = value?.trim();
  if (!name || Array.from(name).some((char) => char.charCodeAt(0) < 32)) return;
  return name;
}

function displayActorEmail(value: string | null): string | undefined {
  const email = value?.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
  return email;
}

/** Only a real timestamp is returned. Arbitrary payload text is dropped. */
function inviteExpiry(value: string | null): string | undefined {
  if (
    !value ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    return;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return;
  return new Date(time).toISOString();
}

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
          tenant_name: string | null;
          actor_id: string | null;
          actor_email: string | null;
          action: string;
          resource_type: string;
          resource_id: string;
          created_at: Date;
          invite_expires_at: string | null;
        }>(
          `SELECT a.id::text, a.tenant_id, NULLIF(btrim(t.name), '') AS tenant_name,
             coalesce(a.actor_subject_id, a.actor_user_id) AS actor_id,
             NULLIF(btrim(actor.email), '') AS actor_email,
             a.action, a.resource_type, a.resource_id, a.created_at,
             CASE
               WHEN a.action = 'enterprise_code.issue' THEN a.payload->>'expiresAt'
             END AS invite_expires_at
           FROM identity_audit_log a
           LEFT JOIN identity_tenants t ON t.id = a.tenant_id
           LEFT JOIN LATERAL (
             SELECT u.email
             FROM identity_users u
             WHERE u.tenant_id = a.tenant_id
               AND (
                 u.id = a.actor_user_id
                 OR (a.actor_kind = 'user' AND u.id = a.actor_subject_id)
                 OR (
                   a.actor_kind = 'account'
                   AND EXISTS (
                     SELECT 1 FROM identity_account_memberships m
                     WHERE m.user_id = u.id
                       AND m.account_id = a.actor_subject_id
                       AND m.tenant_id = a.tenant_id
                       AND m.status = 'linked'
                   )
                 )
               )
             ORDER BY u.id
             LIMIT 1
           ) actor ON true
           WHERE ($1::text IS NULL OR a.tenant_id = $1)
             AND ($2::text IS NULL OR a.id::text = $2)
             AND ($3::text IS NULL OR a.action = $3)
             AND ($4::text IS NULL OR a.resource_type = $4)
             AND ($5::text IS NULL OR a.resource_id = $5)
           ORDER BY a.created_at DESC, a.id DESC
           LIMIT $6 OFFSET $7`,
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
            tenantName: displayTenantName(row.tenant_name),
            actorId: row.actor_id ?? undefined,
            actorEmail: displayActorEmail(row.actor_email),
            action: row.action,
            resourceType: row.resource_type,
            resourceId: row.resource_id,
            expiresAt:
              row.action === 'enterprise_code.issue'
                ? inviteExpiry(row.invite_expires_at)
                : undefined,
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
