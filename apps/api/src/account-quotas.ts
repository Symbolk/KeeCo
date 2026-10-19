import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  AccountParticipationService,
  ParticipationError,
  type IdentityAuthentication
} from '@keeco/identity';
import { MonthlyBudgetService, MonthlyBudgetError } from '@keeco/usage';

/** Read each member's own allowance through verified account participation.
 * Enterprise budgets remain separate; account identity never grants resource access. */
export function registerAccountQuotaRoutes(
  app: FastifyInstance,
  options: {
    pool: Pool;
    resolveAuthentication: (request: FastifyRequest) => IdentityAuthentication | null;
    authorize: (
      actor: { userId: string; tenantId: string },
      permission: string
    ) => Promise<boolean>;
  }
) {
  const participation = new AccountParticipationService(options.pool);
  const budgets = new MonthlyBudgetService(options.pool);
  app.get('/api/self/v1/account-quotas', async (request, reply) => {
    const authentication = options.resolveAuthentication(request);
    if (!authentication)
      return reply.code(401).send({ error: { code: 'authentication_required' } });
    try {
      const { contexts, accountId } = await participation.list(authentication);
      const data = [];
      for (const context of contexts) {
        if (context.state !== 'active' || context.kind === 'platform') continue;
        const source = {
          accountId,
          tenantId: context.tenantId,
          tenantName: context.name,
          kind: context.kind,
          fundingSource:
            context.kind === 'personal'
              ? { kind: 'account' as const, ownerId: accountId }
              : { kind: 'enterprise' as const, ownerId: context.tenantId }
        };
        try {
          const actor = await participation.resolve(authentication, context.id);
          if (!(await options.authorize(actor, 'usage.view_self'))) {
            data.push({ ...source, status: 'unavailable' });
            continue;
          }
          if (!(await budgets.isManaged(actor.tenantId))) {
            // A local account without platform billing is normal, not an error.
            if (context.kind !== 'personal') data.push({ ...source, status: 'not_configured' });
            continue;
          }
          data.push({
            ...source,
            status: 'available',
            quota: await budgets.userView(actor.tenantId, actor.userId)
          });
        } catch (error) {
          if (error instanceof ParticipationError) {
            if (error.code === 'enterprise_authentication_required')
              data.push({ ...source, status: 'authentication_required' });
            // Membership/session may have been revoked since listing. Never return its quota.
            else throw error;
          } else if (error instanceof MonthlyBudgetError) {
            data.push({ ...source, status: 'unavailable' });
          } else throw error;
        }
      }
      return { data };
    } catch (error) {
      if (error instanceof ParticipationError)
        return reply.code(403).send({ error: { code: error.code } });
      throw error;
    }
  });
}
