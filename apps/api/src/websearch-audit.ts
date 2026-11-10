import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';

const query = z.object({
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  tenantId: z.string().optional()
});

export function registerWebSearchAudit(
  app: FastifyInstance,
  pool: Pool,
  allowed: (user: { id: string; tenantId: string }, permission: string) => Promise<boolean>
) {
  app.get('/api/v1/websearch/audit', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const actor = request.sessionPrincipal?.user;
    if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
    const params = query.safeParse(request.query);
    if (!params.success) return reply.code(400).send({ error: { code: 'invalid_query' } });
    const { tenantId, offset, limit } = params.data;
    if (
      (tenantId !== undefined && tenantId !== actor.tenantId) ||
      !(await allowed(actor, 'audit.view'))
    )
      return reply.code(403).send({ error: { code: 'forbidden' } });
    // Read the emitting service's ledger. Only project explicitly safe fields.
    const { rows } = await pool.query(
      `
      SELECT id, created_at AS "createdAt", action, subject_kind AS "subjectKind",
        subject_id AS "actorId", resource_id AS "resourceId",
        jsonb_strip_nulls(jsonb_build_object('status',payload->'status','errorCode',payload->'errorCode',
          'durationMs',payload->'durationMs','revision',payload->'revision','providerKind',payload->'providerKind',
          'providerEnabled',payload->'providerEnabled','blacklistCount',payload->'blacklistCount',
          'whitelistCount',payload->'whitelistCount','hasProviderCredential',payload->'hasProviderCredential')) AS payload
      FROM websearch_audit WHERE tenant_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3
    `,
      [actor.tenantId, limit + 1, offset]
    );
    return { data: rows.slice(0, limit), hasMore: rows.length > limit };
  });
}
