import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  businessWorkflowView,
  exportBusinessWorkflow,
  type BusinessWorkflowStore
} from '@keeco/plugins/builtin/browser';

export function registerBusinessWorkflowRoutes(
  app: FastifyInstance,
  store: BusinessWorkflowStore,
  authorizeSession: (
    actor: { tenantId: string; userId: string },
    sessionId: string
  ) => Promise<void>
) {
  const handle =
    (fn: (request: FastifyRequest, accountId: string) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header('cache-control', 'no-store');
      try {
        const actor = request.localActor;
        if (
          !actor?.accountId ||
          request.accountPrincipal?.authentication.accountId !== actor.accountId
        )
          return reply.code(401).send({ error: { code: 'authentication_required' } });
        return await fn(request, actor.accountId);
      } catch (error) {
        return reply.code(error instanceof z.ZodError ? 400 : 404).send({
          error: {
            code: 'business_workflow_unavailable',
            message: '无法读取能力草稿，请检查会话权限或重新打开。'
          }
        });
      }
    };
  app.get(
    '/api/v1/sessions/:sessionId/business-workflows',
    handle(async (request, accountId) => {
      const { sessionId } = z.object({ sessionId: z.string().uuid() }).parse(request.params);
      await authorizeSession(request.localActor!, sessionId);
      return { workflows: await store.list({ accountId, sessionId }) };
    })
  );
  app.get(
    '/api/v1/business-workflows/:id',
    handle(async (request, accountId) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const value = await store.find(accountId, id);
      await authorizeSession(request.localActor!, value.sessionId);
      return { workflow: businessWorkflowView(value) };
    })
  );
  app.get(
    '/api/v1/business-workflows/:id/export',
    handle(async (request, accountId) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const { revision } = z
        .object({ revision: z.coerce.number().int().positive() })
        .parse(request.query);
      const value = await store.find(accountId, id);
      await authorizeSession(request.localActor!, value.sessionId);
      return exportBusinessWorkflow(value, revision);
    })
  );
}
