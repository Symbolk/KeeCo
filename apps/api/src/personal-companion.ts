import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { CompanionError, PgPersonalCompanion, type SessionService } from '@keeco/session';

export function registerPersonalCompanionRoutes(
  app: FastifyInstance,
  pool: Pool,
  workspaceId: string,
  sessions: SessionService
) {
  const service = new PgPersonalCompanion(pool, workspaceId);
  const use =
    (
      work: (
        actor: { tenantId: string; userId: string },
        request: import('fastify').FastifyRequest
      ) => Promise<unknown>
    ) =>
    async (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      const user = request.sessionPrincipal?.user;
      if (!user) return reply.code(401).send({ error: { code: 'authentication_required' } });
      try {
        return await work({ tenantId: user.tenantId, userId: user.id }, request);
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({ error: { code: 'invalid_request', message: '请检查输入内容。' } });
        if (!(error instanceof CompanionError)) throw error;
        return reply.code(error.code === 'personal_space_required' ? 403 : 409).send({
          error: {
            code: error.code,
            message:
              error.code === 'personal_space_required'
                ? '交心属于你的独立个人空间，请先进入个人空间。'
                : '交心状态已变化，请刷新后重试。'
          }
        });
      }
    };
  app.post(
    '/api/v1/personal-companion',
    use(async (actor) => ({ companion: await service.ensure(actor) }))
  );
  app.get(
    '/api/v1/personal-companion',
    use(async (actor) => ({
      companion: await service.read(actor),
      handoffs: await service.handoffs(actor)
    }))
  );
  app.post(
    '/api/v1/personal-companion/visit',
    use(async (actor, request) => {
      const { timeZone } = z
        .strictObject({
          timeZone: z
            .string()
            .max(100)
            .refine((value) => {
              try {
                new Intl.DateTimeFormat('en', { timeZone: value }).format();
                return true;
              } catch {
                return false;
              }
            })
        })
        .parse(request.body);
      return { greeting: await service.visit(actor, timeZone) };
    })
  );
  app.post(
    '/api/v1/personal-companion/settings',
    use(async (actor, request) => ({
      companion: await service.configure(
        actor,
        z
          .strictObject({
            autoRemember: z.boolean(),
            expectedRevision: z.number().int().positive()
          })
          .parse(request.body)
      )
    }))
  );
  app.post(
    '/api/v1/personal-companion/handoffs',
    use(async (actor, request) => {
      const body = z
        .strictObject({
          submissionToken: z.string().min(8).max(200),
          text: z.string().trim().min(1).max(10000)
        })
        .parse(request.body);
      const source = await service.read(actor);
      if (!source) throw new CompanionError('personal_space_required');
      const result = await sessions.submit(
        { tenantId: actor.tenantId, workspaceId },
        {
          type: 'human',
          id: actor.userId,
          authorityCeiling: { tenantId: actor.tenantId, workspaceId }
        },
        { ...body, kind: 'context', content: { text: body.text } }
      );
      if (!result.ok) throw new CompanionError('companion_conflict');
      await service.link(actor, result.sessionId);
      return { sessionId: result.sessionId };
    })
  );
  // Personal conversations cannot become a shared/project-owned container through generic routes.
  app.addHook('preHandler', async (request, reply) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
    const match = /^\/api\/v1\/sessions\/([^/]+)(\/.*)?$/.exec(request.url.split('?')[0]!);
    if (!match) return;
    const suffix = match[2] ?? '';
    if (!(
      (request.method === 'PATCH' && !suffix) ||
      suffix === '/project' ||
      suffix.startsWith('/members')
    ))
      return;
    if (!(await service.isSession(decodeURIComponent(match[1]!)))) return;
    const user = request.sessionPrincipal?.user;
    if (
      !user ||
      !(await service.read(
        { tenantId: user.tenantId, userId: user.id },
        decodeURIComponent(match[1]!)
      ))
    )
      return reply.code(404).send({ error: { code: 'session_not_found' } });
    return reply.code(409).send({
      error: {
        code: 'personal_companion_reserved',
        message: '交心是你的常驻个人会话，不能归档、移动到项目或添加参与者。'
      }
    });
  });
  return service;
}
