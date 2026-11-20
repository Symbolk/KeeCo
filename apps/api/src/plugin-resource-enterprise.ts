import {
  ParticipationError,
  type AccountAuthentication,
  type AccountParticipationService,
  type IdentityAuthorizationService
} from '@keeco/identity';
import { managementRequestContext } from './management-credentials.js';
import type { AppStoreManagementAdapters } from '@keeco/plugin-platform/resources';

/** Uses the live identity directory and existing resource authorization authority. */
export function resourceEnterpriseAuthorization(
  participation: AccountParticipationService,
  authorization: IdentityAuthorizationService
): NonNullable<AppStoreManagementAdapters['enterprise']> {
  return {
    async authorize(accountId, enterpriseId, authentication) {
      if (!authentication || typeof authentication !== 'object') return false;
      const proof = authentication as Partial<AccountAuthentication>;
      if (
        proof.kind !== 'account-session' ||
        proof.accountId !== accountId ||
        typeof proof.sessionId !== 'string'
      )
        return false;
      const source = proof as AccountAuthentication;
      const scope = managementRequestContext.getStore()?.scope;
      if (!scope || scope.tenantId !== enterpriseId) return false;
      try {
        const memberships = await participation.list(source);
        if (memberships.accountId !== accountId) return false;
        const target = memberships.contexts.find(
          (context) =>
            context.tenantId === enterpriseId &&
            context.state === 'active' &&
            (context.kind === 'organization' || context.kind === 'team')
        );
        if (!target) return false;
        // resolve expects the directory membership ID, not the tenant ID.
        // It rechecks authentication, live membership and existing SSO requirements.
        const actor = await participation.resolve(source, target.id);
        if (
          actor.accountId !== accountId ||
          actor.tenantId !== enterpriseId ||
          actor.userId !== scope.userId
        )
          return false;
        return (
          await authorization.authorize({
            subjectId: actor.userId,
            scope: { kind: 'tenant', tenantId: enterpriseId },
            permission: 'app-store.manage'
          })
        ).allowed;
      } catch (error) {
        if (error instanceof ParticipationError) return false;
        throw error;
      }
    }
  };
}
