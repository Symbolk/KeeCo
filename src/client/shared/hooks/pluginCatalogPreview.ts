import { useQuery } from '@tanstack/react-query';
import { pluginMarketApi } from '../api';
import { queryKeys } from './queryKeys';

/** The desktop preview uses the same product identities as the full marketplace. */
export function usePluginCatalogPreview(tenantId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.pluginMarket.catalog(tenantId), 'desktop-preview'],
    queryFn: ({ signal }) => pluginMarketApi.listEnterpriseCatalog({ pageSize: 6 }, signal),
    enabled: enabled && Boolean(tenantId),
    retry: false
  });
}
