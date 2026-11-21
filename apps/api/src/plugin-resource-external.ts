import type { FastifyRequest } from 'fastify';
import type { AppStoreOwner } from '@keeco/contracts';
import {
  AppStoreError,
  type ExternalArtifactCipher,
  type ExternalPublicationActor
} from '@keeco/plugin-platform/resources';
import { DEV_FALLBACK_KEY_ID, type SecretsBox, type SecretsAccess } from '@keeco/secrets';
import type {
  AccountAuthentication,
  AccountParticipationService,
  IdentityAuthorizationService,
  ManagementSessionService
} from '@keeco/identity';
import { resolvePluginResourcePrincipal } from './plugin-resources.js';
import { managementRequestContext } from './management-credentials.js';
import { resourceEnterpriseAuthorization } from './plugin-resource-enterprise.js';

export type ExternalAuthorityProof =
  | { kind: 'local-owner'; ownerId: string }
  | { kind: 'account'; authentication: AccountAuthentication; managementReference: string | null };
export async function captureExternalPublicationAuthority(
  request: FastifyRequest,
  owner: AppStoreOwner,
  personalScope?: (accountId: string) => Promise<{ tenantId: string; userId: string } | null>
): Promise<{ actor: ExternalPublicationActor; proof: ExternalAuthorityProof }> {
  const authenticated = resolvePluginResourcePrincipal(request);
  if (!authenticated) throw new AppStoreError('app_store_unauthenticated');
  if (request.localActor) {
    if (owner.kind !== 'local-owner' || owner.id !== request.localActor.ownerId)
      throw new AppStoreError('app_store_forbidden');
    return {
      actor: {
        owner,
        uploader: authenticated.owner,
        scope: { tenantId: request.localActor.tenantId, userId: request.localActor.userId }
      },
      proof: { kind: 'local-owner', ownerId: owner.id }
    };
  }
  const authentication = authenticated.authentication as AccountAuthentication | undefined;
  if (
    authentication?.kind !== 'account-session' ||
    authentication.accountId !== authenticated.owner.id
  )
    throw new AppStoreError('app_store_unauthenticated');
  const management = managementRequestContext.getStore()?.scope;
  const scope =
    owner.kind === 'enterprise'
      ? management
      : personalScope
        ? await personalScope(authentication.accountId)
        : request.sessionPrincipal
          ? {
              tenantId: request.sessionPrincipal.user.tenantId,
              userId: request.sessionPrincipal.user.id
            }
          : null;
  if (
    !scope ||
    (owner.kind === 'enterprise' &&
      (scope.tenantId !== owner.id || !management?.credentialReference))
  )
    throw new AppStoreError('app_store_forbidden');
  return {
    actor: {
      owner,
      uploader: authenticated.owner,
      scope: { tenantId: scope.tenantId, userId: scope.userId }
    },
    proof: {
      kind: 'account',
      authentication: {
        kind: 'account-session',
        accountId: authentication.accountId,
        sessionId: authentication.sessionId
      },
      managementReference: owner.kind === 'enterprise' ? management!.credentialReference! : null
    }
  };
}
/** Existing authenticated encryption and key rotation authority; no developer-key fallback. */
export function externalArtifactCipher(
  provider: SecretsBox | SecretsAccess
): ExternalArtifactCipher {
  const box = async () => {
    const current = 'box' in provider ? await provider.box() : provider;
    if (current.activeKeyId === DEV_FALLBACK_KEY_ID)
      throw new AppStoreError('app_store_unavailable');
    return current;
  };
  return {
    seal: async (bytes, aad) =>
      Buffer.from((await box()).encrypt(Buffer.from(bytes).toString('base64'), aad)),
    open: async (bytes, aad) => {
      await box();
      const encoded = Buffer.from(bytes).toString('utf8');
      return Buffer.from(
        await ('unseal' in provider
          ? provider.unseal(encoded, aad)
          : provider.decrypt(encoded, aad)),
        'base64'
      );
    }
  };
}
export function webExternalPublicationAuthority(
  participation: AccountParticipationService,
  authorization: IdentityAuthorizationService,
  management: ManagementSessionService
) {
  const enterprise = resourceEnterpriseAuthorization(participation, authorization);
  return async (owner: AppStoreOwner, raw: unknown): Promise<boolean> => {
    if (!raw || typeof raw !== 'object') return false;
    const proof = raw as Partial<Extract<ExternalAuthorityProof, { kind: 'account' }>>;
    const authentication = proof.authentication;
    if (proof.kind !== 'account' || authentication?.kind !== 'account-session') return false;
    try {
      const current = await participation.list(authentication);
      if (current.accountId !== authentication.accountId) return false;
      if (owner.kind === 'account')
        return owner.id === current.accountId && proof.managementReference === null;
      if (owner.kind !== 'enterprise' || typeof proof.managementReference !== 'string')
        return false;
      const scope = await management.resolveReference(proof.managementReference, authentication);
      if (!scope || scope.tenantId !== owner.id) return false;
      return managementRequestContext.run({ scope }, () =>
        enterprise.authorize(authentication.accountId, owner.id, authentication)
      );
    } catch {
      return false;
    }
  };
}
