import {
  CatalogError,
  ProviderCredentialResolver,
  resolveAuthorizedModelById,
  resolveDefaultModelIdentifier,
  resolveNativeBinding,
  type ModelAccessPolicy,
  type ModelCatalogStore,
  type ModelRecord
} from '@keeco/model-gateway/portable';
import { ModelAuthorityError, type ModelAuthority } from '@keeco/agent-runtime';

/**
 * E01 model-gateway adapter, extracted from `adapters.ts` (phase 5d,
 * 2026-10-23) so the mobile trusted bundle can compose the SAME authority
 * without dragging adapters.ts's Node-only siblings (identity's pg reads,
 * agent/skill plugin barrels, the workflow harness) into its closure. The
 * function body is the one that lived in adapters.ts, unchanged;
 * `adapters.ts` re-exports it so every existing import path keeps working.
 */

/**
 * Model-gateway adapter: one authorized resolution + the principal's default
 * identifier. Without a credential resolver the adapter REFUSES resolution —
 * a sealed model fact that could never be decrypted must not exist.
 */
export function modelAuthorityOf(
  store: ModelCatalogStore,
  policy: ModelAccessPolicy,
  credentials: ProviderCredentialResolver | null
): ModelAuthority {
  return {
    async resolveAuthorized(principal, identifier, catalogId) {
      if (!credentials)
        throw new ModelAuthorityError(
          'model_unavailable',
          'provider credential authority unavailable; runs are refused rather than executed without decryption'
        );
      try {
        const resolved =
          catalogId == null
            ? await resolveNativeBinding(store, policy, principal, identifier)
            : await resolveAuthorizedModelById(store, policy, principal, catalogId);
        if (catalogId === null && resolved.model.id !== null)
          throw new ModelAuthorityError('model_unavailable', 'Personal provider binding changed');
        credentials.resolve(resolved.provider);
        const enterpriseProvided =
          resolved.model.id !== null &&
          (await policy.isEnterpriseResource?.(resolved.model as ModelRecord)) === true;
        return {
          enterpriseProvided,
          modelOrigin: enterpriseProvided ? 'cloud-enterprise' : policy.personalModelOrigin,
          modelCatalogId: resolved.model.id,
          routeId: resolved.route.id,
          providerId: resolved.provider.id,
          routeProtocol: resolved.route.protocol,
          upstreamModelId: resolved.route.upstreamModelId,
          providerBaseUrl: resolved.provider.baseUrl,
          protocolCapabilities: resolved.model.protocolCapabilities
        };
      } catch (error) {
        if (error instanceof CatalogError) {
          if (error.code === 'model_not_authorized')
            throw new ModelAuthorityError(
              'model_not_authorized',
              `model ${identifier} is not available to this principal`
            );
          if (error.code === 'modelhub_not_found' || error.code === 'model_route_unavailable')
            throw new ModelAuthorityError(
              'model_unavailable',
              `model ${identifier} has no usable route`
            );
        }
        throw new ModelAuthorityError('authority_failed', 'model authority failed');
      }
    },
    defaultIdentifier(principal) {
      return resolveDefaultModelIdentifier(store, policy, principal);
    }
  };
}
