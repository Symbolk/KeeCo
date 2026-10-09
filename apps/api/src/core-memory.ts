import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CoreMemory, CoreMemoryError } from '@keeco/memory';
import { type ScopedMemoryActor } from '@keeco/execution-plane';
import {
  memoryScopeRefSchema,
  saveScopedMemorySchema,
  deleteScopedMemorySchema
} from '@keeco/contracts';

export function registerCoreMemoryRoutes(
  app: FastifyInstance,
  service: CoreMemory<ScopedMemoryActor>
) {
  const actor = (request: FastifyRequest): ScopedMemoryActor | null => {
    const account =
      request.accountPrincipal?.authentication ?? request.sessionPrincipal?.accountAuthentication;
    if (account) return { account };
    const user = request.sessionPrincipal?.user;
    return user ? { user: { id: user.id, tenantId: user.tenantId } } : null;
  };
  const use =
    (work: (source: ScopedMemoryActor, request: FastifyRequest) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      const source = actor(request);
      if (!source)
        return reply
          .code(401)
          .send({ error: { code: 'authentication_required', message: '请先登录。' } });
      try {
        return await work(source, request);
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({ error: { code: 'memory_invalid', message: '请检查标题、正文和版本。' } });
        if (!(error instanceof CoreMemoryError)) throw error;
        const status =
          error.code === 'memory_denied' ? 403 : error.code === 'memory_invalid' ? 400 : 409;
        return reply.code(status).send({
          error: {
            code: error.code,
            message: status === 403 ? '当前没有此范围的权限。' : '记忆已发生变化，请刷新后重试。'
          }
        });
      }
    };
  app.get(
    '/api/v1/memory/scopes',
    use(async (source) => ({ scopes: await service.scopes(source) }))
  );
  app.get(
    '/api/v1/memory/records',
    use(async (source, request) => {
      const query = memoryScopeRefSchema
        .extend({ query: z.string().max(500).optional() })
        .parse(request.query);
      return { records: await service.list(source, query, query.query) };
    })
  );
  app.post(
    '/api/v1/memory/records',
    { bodyLimit: 4_100_000 },
    use((source, request) => service.save(source, saveScopedMemorySchema.parse(request.body)))
  );
  app.post(
    '/api/v1/memory/records/forget',
    use((source, request) => service.forget(source, deleteScopedMemorySchema.parse(request.body)))
  );
}
