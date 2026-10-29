import { useEffect } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { loadHomeTodos, type HomeProcessingSnapshot } from './homeDashboardData';

/** Homepage and authorization decisions share the same authorized read/cache. */
export function useSessionAttention(
  identity: string,
  enabled: boolean,
  onProgress?: (snapshot: HomeProcessingSnapshot) => void
) {
  const language = useInterfaceLanguage();
  const pending = useInfiniteQuery({
    queryKey: ['home-dashboard', identity, 'pending', language],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => loadHomeTodos(pageParam, signal, onProgress),
    getNextPageParam: page => page.nextCursor,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 30_000
  });
  useEffect(() => {
    if (enabled && pending.hasNextPage && !pending.isFetching && !pending.isFetchNextPageError)
      void pending.fetchNextPage();
  }, [enabled, pending.hasNextPage, pending.isFetching, pending.isFetchNextPageError, pending.fetchNextPage]);
  return pending;
}
