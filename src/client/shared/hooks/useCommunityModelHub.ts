import { useEffect, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiQuery } from '../api/client';
import { useAuth } from '../auth';
import { useHostFeature } from '../host/useHostFeature';
import type { ModelSpecView, ProtocolSpecView } from '../api/types';
import {
  installModelReferenceCatalog,
  type ModelProviderReference,
  type ModelReference
} from '../modelReferences';

export interface CommunityModelAsset extends ModelSpecView {
  modelIds: string[];
  defaultModelId: string;
  aliases: string[];
  strengths: string[];
  pricingNote: string;
  officialPrices: Array<{
    dimension: string;
    amount: string;
    currency: string;
    unit: string;
    unitQuantity: number;
    modelVersion: string;
    region: string;
    conditions: string;
    effectiveFrom: string | null;
    effectiveTo: string | null;
    sourceUrl: string;
    checkedAt: string;
  }>;
  sources: Array<{
    url: string;
    kind: string;
    checkedAt: string | null;
    notes: string;
    supportsReleaseDate: boolean;
  }>;
}
export interface CommunityModelHubView {
  catalog: {
    revision: string;
    models: CommunityModelAsset[];
    providers: ModelProviderReference[];
    protocols: ProtocolSpecView[];
  };
  meta: { state: 'live' | 'stale'; checkedAt: string; publicUrl: string; revision: string };
}
let version = '';
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function useModelReferenceRevision() {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => ''
  );
}
export function CommunityModelHubBootstrap() {
  useCommunityModelHub();
  return null;
}

export function useCommunityModelHub() {
  const available = useHostFeature('communityModelHub');
  const { status } = useAuth();
  const revision = useModelReferenceRevision();
  const query = useQuery({
    queryKey: ['communityModelHub'],
    queryFn: () => apiQuery<CommunityModelHubView>('/api/v1/model-hub'),
    enabled: status === 'authenticated' && available,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1
  });
  useEffect(() => {
    if (!query.data || query.data.catalog.revision === version) return;
    const { catalog } = query.data;
    const models: ModelReference[] = catalog.models.map((model) => ({
      id: model.id,
      ...(model.i18n ? { i18n: model.i18n } : {}),
      providerId: model.vendor,
      displayName: model.displayName,
      publisher: model.publisher,
      ...(model.releaseDate ? { releasedAt: model.releaseDate } : {}),
      status: model.status,
      modelSource: model.modelSource,
      modelIds: model.modelIds,
      defaultModelId: model.defaultModelId,
      aliases: model.aliases,
      modelTypes: model.modelTypes,
      capabilities: model.modelFeatures,
      modalities: model.modalities.filter((m): m is 'text' | 'image' | 'audio' | 'video' =>
        ['text', 'image', 'audio', 'video'].includes(m)
      ),
      contextLength: model.contextWindow,
      maxOutputTokens: model.maxOutputTokens,
      description: model.description,
      strengths: model.strengths,
      pricingNote: model.pricingNote,
      docsUrl: model.openDocUrl,
      sourceUrls: model.sources.map((source) => source.url),
      verifiedAt:
        model.sources
          .map((source) => source.checkedAt ?? '')
          .sort()
          .slice(-1)[0] ?? ''
    }));
    installModelReferenceCatalog({
      version: catalog.revision,
      verifiedAt: '',
      providers: catalog.providers,
      models
    });
    version = catalog.revision;
    for (const listener of listeners) listener();
  }, [query.data]);
  return { ...query, revision };
}
