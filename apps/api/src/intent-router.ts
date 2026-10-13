import type { FastifyInstance, FastifyRequest } from 'fastify';
import { IntentRouterError, type IntentRouterService } from '@keeco/intent-router';
import { z } from 'zod';

/** Only cookie-authenticated human requests may resolve a suggestion; no tool exposes this route. */
export function registerIntentRouterRoutes(app: FastifyInstance, router: IntentRouterService) {
  const use =
    (resolve: boolean) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      const user = request.sessionPrincipal?.user;
      if (!user) return reply.code(401).send({ error: { code: 'authentication_required' } });
      const id = (request.params as { id: string }).id;
      const subjects = request.resourceActors ?? [{ tenantId: user.tenantId, userId: user.id }];
      try {
        for (const actor of subjects) {
          let suggestion;
          try {
            suggestion = await router.get(actor, id);
          } catch (error) {
            if (error instanceof IntentRouterError && error.code === 'denied') continue;
            throw error;
          }
          return resolve
            ? { destination: await router.resolve(actor, id, request.body) }
            : { suggestion };
        }
        throw new IntentRouterError('denied');
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({ error: { code: 'intent_invalid', message: '请检查建议内容。' } });
        if (error instanceof IntentRouterError)
          return reply
            .code(error.code === 'denied' ? 404 : 409)
            .send({
              error: {
                code: `intent_${error.code}`,
                message:
                  error.code === 'expired'
                    ? '建议已过期，请重新生成。'
                    : error.code === 'conflict'
                      ? '这项建议已按之前的选择处理，请刷新查看。'
                      : '建议或目标已不可用，请重新选择。'
              }
            });
        throw error;
      }
    };
  app.get('/api/v1/intent-suggestions/:id', use(false));
  app.post('/api/v1/intent-suggestions/:id/resolve', use(true));
}
