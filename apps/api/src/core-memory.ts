import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CoreMemory,
  CoreMemoryError,
  memoryOrganizationPlugin,
  previewMemoryRecall
} from '@keeco/plugins/builtin/memory';
import type { Context } from '@keeco/cordis';
import { type ScopedMemoryActor } from '@keeco/execution-plane';
import {
  memoryRecallPreviewSchema,
  memoryScopeRefSchema,
  saveScopedMemorySchema,
  deleteScopedMemorySchema,
  saveMemoryDocumentSchema,
  saveProjectMemorySchema
} from '@keeco/contracts';

type MemoryRouteService = Pick<
  CoreMemory<ScopedMemoryActor>,
  | 'scopes'
  | 'list'
  | 'save'
  | 'forget'
  | 'document'
  | 'saveDocument'
  | 'history'
  | 'historyIndex'
  | 'historyVersion'
>;
export async function registerCoreMemoryRoutes(
  app: FastifyInstance,
  sourceService: MemoryRouteService | (() => MemoryRouteService),
  context?: Context,
  resolveActor?: (request: FastifyRequest) => ScopedMemoryActor | null
) {
  const current = () => (typeof sourceService === 'function' ? sourceService() : sourceService);
  const service: MemoryRouteService = {
    scopes: (...args) => current().scopes(...args),
    list: (...args) => current().list(...args),
    save: (...args) => current().save(...args),
    forget: (...args) => current().forget(...args),
    document: (...args) => current().document(...args),
    saveDocument: (...args) => current().saveDocument(...args),
    history: (...args) => current().history(...args),
    historyIndex: (...args) => current().historyIndex(...args),
    historyVersion: (...args) => current().historyVersion(...args)
  };
  if (context && !context.get('memoryOrganization'))
    await context.plugin({ ...memoryOrganizationPlugin, inject: ['memory'] });
  const actor =
    resolveActor ??
    ((request: FastifyRequest): ScopedMemoryActor | null => {
      const account =
        request.accountPrincipal?.authentication ?? request.sessionPrincipal?.accountAuthentication;
      if (account) return { account };
      const user = request.sessionPrincipal?.user;
      return user ? { user: { id: user.id, tenantId: user.tenantId } } : null;
    });
  const use =
    (
      work: (
        source: ScopedMemoryActor,
        request: FastifyRequest,
        reply: import('fastify').FastifyReply
      ) => Promise<unknown>
    ) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      const source = actor(request);
      if (!source)
        return reply
          .code(401)
          .send({ error: { code: 'authentication_required', message: '请先登录。' } });
      const memory = context?.get('memory');
      if (context && (!memory || memory.closed))
        return reply
          .code(503)
          .send({ error: { code: 'memory_unavailable', message: '记忆插件已停用或暂不可用。' } });
      try {
        return await work(source, request, reply);
      } catch (error) {
        if (error instanceof Error && error.message === 'core_memory_closed')
          return reply
            .code(503)
            .send({ error: { code: 'memory_unavailable', message: '记忆插件已停用或暂不可用。' } });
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
  app.get(
    '/api/v1/memory/document/history/index',
    use(async (source, request) => {
      const { kind, id, ...page } = memoryScopeRefSchema
        .extend({
          beforeRevision: z.coerce.number().int().positive().optional(),
          limit: z.coerce.number().int().min(1).max(50).optional()
        })
        .strict()
        .parse(request.query);
      return service.historyIndex(
        source,
        { kind, id },
        {
          ...(page.beforeRevision !== undefined ? { beforeRevision: page.beforeRevision } : {}),
          ...(page.limit !== undefined ? { limit: page.limit } : {})
        }
      );
    })
  );
  app.get(
    '/api/v1/memory/document/history/version',
    use(async (source, request, reply) => {
      const { kind, id, revision } = memoryScopeRefSchema
        .extend({
          revision: z.coerce.number().int().positive()
        })
        .strict()
        .parse(request.query);
      const version = await service.historyVersion(source, { kind, id }, revision);
      if (!version)
        return reply.code(404).send({
          error: {
            code: 'memory_history_version_missing',
            message: '此版本已不可用，请重新读取版本历史。'
          }
        });
      return { version };
    })
  );
  if (context)
    app.post(
      '/api/v1/memory/document/organize',
      use(async (source, request) => {
        const scope = memoryScopeRefSchema.parse(request.body);
        if (
          !(await service.scopes(source)).some(
            (s) => s.kind === scope.kind && s.id === scope.id && s.writable
          )
        )
          throw new CoreMemoryError('memory_denied');
        const base = await service.document(source, scope);
        const result = await context
          .get('memoryOrganization')!
          .propose(base.memory.text, AbortSignal.timeout(5000));
        const current = await service.document(source, scope);
        if (base.revision !== current.revision) throw new CoreMemoryError('memory_conflict');
        return { base, ...result };
      })
    );
  if (context)
    app.post(
      '/api/v1/memory/recall-preview',
      use(async (source, request) => {
        const policy = context.get('contextPolicy');
        if (!policy) throw new Error('context_policy_unavailable');
        return previewMemoryRecall(
          service,
          source,
          memoryRecallPreviewSchema.parse(request.body),
          policy,
          AbortSignal.timeout(5000)
        );
      })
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
