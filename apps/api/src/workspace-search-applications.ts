import type { AppStoreManagementService } from '@keeco/app-store';
import type { FastifyRequest } from 'fastify';
import { resolveAppStorePrincipal } from './app-store.js';
import type { SearchRow } from './workspace-search.js';

/** Same authenticated owner and visibility as the store page, independent of tenant aliases. */
export async function searchStoreApplications(
  service: AppStoreManagementService | undefined,
  request: FastifyRequest,
  query: string,
  take: number
): Promise<SearchRow[]> {
  const principal = resolveAppStorePrincipal(request);
  if (!service || !principal) throw new Error('app_store_search_unavailable');
  const owner = await service.resolveOwner(principal);
  const entries = await service.searchItems(owner, query, take);
  return entries.map(({ item }) => ({
    id: item.id,
    kind: 'store-application',
    title: item.name,
    excerpt: item.summary.slice(0, 180),
    location: '应用商店',
    updated_at: new Date(item.createdAt),
    matched_field: item.name.toLocaleLowerCase().includes(query) ? 'title' : 'content'
  }));
}
