import type { FastifyInstance } from 'fastify';
import { ParticipationError, type AccountParticipationService } from '@keeco/identity';
import { accountContextsResponseSchema, leaveAccountContextSchema } from '@keeco/contracts';

/** Account-owned endpoints. They never mutate a session's active tenant. */
export function registerAccountContextRoutes(
  app: FastifyInstance,
  participation: AccountParticipationService
): void {
  app.get('/api/v1/account/contexts', async (request, reply) => {
    const principal = request.sessionPrincipal;
    const source =
      request.accountPrincipal?.authentication ??
      principal?.accountAuthentication ??
      principal?.authenticatedUserId ??
      principal?.user.id;
    if (!source) return reply.code(401).send({ error: { code: 'authentication_required' } });
    try {
      return accountContextsResponseSchema.parse(await participation.list(source));
    } catch (error) {
      if (error instanceof ParticipationError)
        return reply.code(403).send({ error: { code: error.code } });
      throw error;
    }
  });
  app.post('/api/v1/account/contexts/leave', async (request, reply) => {
    const principal = request.sessionPrincipal;
    const source =
      request.accountPrincipal?.authentication ??
      principal?.accountAuthentication ??
      principal?.authenticatedUserId ??
      principal?.user.id;
    if (!source) return reply.code(401).send({ error: { code: 'authentication_required' } });
    const parsed = leaveAccountContextSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'invalid_context' } });
    const { contextId } = parsed.data;
    try {
      await participation.leave(source, contextId);
      return { contextId, state: 'left' };
    } catch (error) {
      if (error instanceof ParticipationError)
        return reply
          .code(
            error.code === 'context_unavailable'
              ? 404
              : error.code === 'account_authentication_required'
                ? 403
                : 409
          )
          .send({ error: { code: error.code } });
      throw error;
    }
  });
}
