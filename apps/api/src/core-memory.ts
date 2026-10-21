import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CoreMemory, CoreMemoryError } from '@keeco/plugins/builtin/memory';
import { type ScopedMemoryActor } from '@keeco/execution-plane';
import {
  memoryScopeRefSchema,
  saveScopedMemorySchema,
  deleteScopedMemorySchema,
  saveMemoryDocumentSchema,
  saveProjectMemorySchema
} from '@keeco/contracts';

export function registerCoreMemoryRoutes(
  app: FastifyInstance,
  service: Pick<CoreMemory<ScopedMemoryActor>, 'scopes' | 'list' | 'save' | 'forget' | 'document' | 'saveDocument' | 'history'>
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
            .send({ error: { code: 'memory_invalid', message: '请检查记忆内容。' } });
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
  // Compatibility URLs for older clients; writes now replace the one scope document.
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
    use((source, request) => {
      const input = saveScopedMemorySchema.parse(request.body);
      if (input.scope.kind === 'project') throw new CoreMemoryError('memory_invalid');
      return service.save(source, input);
    })
  );
  app.post(
    '/api/v1/memory/records/forget',
    use((source, request) => {
      const input = deleteScopedMemorySchema.parse(request.body);
      if (input.scope.kind === 'project') throw new CoreMemoryError('memory_invalid');
      return service.forget(source, input);
    })
  );
  app.get(
    '/api/v1/memory/document',
    use((source, request) => service.document(source, memoryScopeRefSchema.parse(request.query)))
  );
  app.post(
    '/api/v1/memory/document',
    { bodyLimit: 4_100_000 },
    use((source, request) =>
      service.saveDocument(source, saveMemoryDocumentSchema.parse(request.body))
    )
  );
  app.get(
    '/api/v1/memory/document/history',
    use(async (source, request) => ({
      history: await service.history(source, memoryScopeRefSchema.parse(request.query))
    }))
  );
  const projectScope = (request: FastifyRequest) => ({
    kind: 'project' as const,
    id: z.object({ projectId: z.string().min(1) }).parse(request.params).projectId
  });
  app.get(
    '/api/v1/projects/:projectId/memory',
    use(async (source, request) => {
      const { private: _private, ...document } = await service.document(
        source,
        projectScope(request)
      );
      return document;
    })
  );
  app.post(
    '/api/v1/projects/:projectId/memory',
    { bodyLimit: 4_100_000 },
    use(async (source, request) => {
      const input = saveProjectMemorySchema.parse(request.body);
      const receipt = await service.save(source, {
        scope: projectScope(request),
        title: '项目记忆',
        body: input.memory.text,
        enabled: input.enabled,
        private: false,
        expectedRevision: input.expectedRevision,
        commandId: input.commandId
      });
      return { revision: receipt.revision, replayed: receipt.replayed };
    })
  );
}
