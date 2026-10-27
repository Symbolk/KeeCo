import type { AuthorizedModel, DiscoveredProviderModel, SelfMaasProviderView } from '../api';

export type ComposerExecutionModel = AuthorizedModel & {
  unavailableReason?: string;
  personalDirect?: boolean;
};

export function discoveredComposerModel(
  provider: SelfMaasProviderView,
  discovered: DiscoveredProviderModel
): ComposerExecutionModel {
  // This is an execution reference, never a catalog ID. The Gateway resolves
  // the provider under the current tenant/user and preserves the upstream ID.
  const modelId = `personal/${provider.id}/${discovered.id}`;
  return {
    modelId,
    modelOrigin: provider.modelOrigin,
    upstreamModelId: discovered.id,
    displayName: discovered.displayName || discovered.id,
    modelTypes: [],
    modelFeatures: [],
    contextLength: discovered.contextLength ?? 0,
    providerId: provider.id,
    providerKey: provider.providerKey,
    providerName: provider.name,
    providerKind: provider.providerKey || '',
    baseUrl: provider.baseUrl,
    priceCurrency: 'CNY',
    inputPriceCurrency: 'CNY',
    outputPriceCurrency: 'CNY',
    cachePriceCurrency: 'CNY',
    inputPriceCentsPer1k: 0,
    outputPriceCentsPer1k: 0,
    cachePriceCentsPer1k: 0,
    implicitCacheHitPriceCentsPer1k: 0,
    explicitCacheReadPriceCentsPer1k: 0,
    explicitCacheCreate5mPriceCentsPer1k: 0,
    explicitCacheCreate1hPriceCentsPer1k: 0,
    personalDirect: true,
    unavailableReason:
      provider.status !== 'active'
        ? '供应商已停用'
        : provider.credentialStatus !== 'ok'
          ? '请先在个人供应商中配置有效凭据'
          : undefined
  };
}
