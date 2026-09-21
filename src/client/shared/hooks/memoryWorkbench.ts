import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { memoryWorkbenchApi } from '../api/endpoints';
import type { ApiError } from '../api/errors';
import type {
  MemoryGraphResponse,
  MemoryImportRequest,
  MemoryItem,
  MemoryItemFilters,
  MemoryItemsResponse,
  MemoryPluginDirectoryResponse,
  MemoryPluginFileResponse,
  MemoryPluginHealth,
  MemoryPluginPushResponse,
  MemoryPluginSearchRequest,
  MemoryPluginSearchResponse,
  MemoryPluginSessionsResponse
} from '../api/memoryWorkbenchTypes';
import { queryKeys } from './queryKeys';

type QueryOptions<T> = Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>;

export function useMemoryItems(
  filters: MemoryItemFilters = {},
  options?: QueryOptions<MemoryItemsResponse>
) {
  return useQuery<MemoryItemsResponse, ApiError>({
    queryKey: queryKeys.memoryWorkbench.items(filters),
    queryFn: () => memoryWorkbenchApi.queryItems(filters),
    ...options
  });
}

export function useMemoryItem(id?: string, options?: QueryOptions<MemoryItem>) {
  return useQuery<MemoryItem, ApiError>({
    ...options,
    queryKey: queryKeys.memoryWorkbench.item(id ?? 'none'),
    queryFn: () => memoryWorkbenchApi.getItem(id ?? ''),
    enabled: Boolean(id) && (options?.enabled ?? true)
  });
}

export function useMemoryGraph(centerId?: string, options?: QueryOptions<MemoryGraphResponse>) {
  return useQuery<MemoryGraphResponse, ApiError>({
    queryKey: queryKeys.memoryWorkbench.graph(centerId),
    queryFn: () => memoryWorkbenchApi.queryGraph(centerId),
    ...options
  });
}

export function useMemoryPluginHealth(options?: QueryOptions<MemoryPluginHealth>) {
  return useQuery<MemoryPluginHealth, ApiError>({
    queryKey: queryKeys.memoryWorkbench.pluginHealth,
    queryFn: memoryWorkbenchApi.pluginHealth,
    retry: false,
    refetchInterval: 30_000,
    ...options
  });
}

export function useMemoryPluginSessions(
  pluginId?: string,
  options?: QueryOptions<MemoryPluginSessionsResponse>
) {
  return useQuery<MemoryPluginSessionsResponse, ApiError>({
    queryKey: queryKeys.memoryWorkbench.pluginSessions(pluginId),
    queryFn: () => memoryWorkbenchApi.pluginSessions(pluginId),
    ...options
  });
}

export function useMemoryPluginFiles(
  pluginId?: string,
  uri?: string,
  options?: QueryOptions<MemoryPluginDirectoryResponse>
) {
  return useQuery<MemoryPluginDirectoryResponse, ApiError>({
    queryKey: queryKeys.memoryWorkbench.pluginFiles(pluginId, uri),
    queryFn: () => memoryWorkbenchApi.pluginFiles(pluginId, uri),
    ...options
  });
}

export function useMemoryPluginFile(
  pluginId?: string,
  uri?: string,
  options?: QueryOptions<MemoryPluginFileResponse>
) {
  return useQuery<MemoryPluginFileResponse, ApiError>({
    queryKey: queryKeys.memoryWorkbench.pluginFile(pluginId, uri ?? 'none'),
    queryFn: () => memoryWorkbenchApi.pluginFile(uri ?? '', pluginId),
    enabled: Boolean(uri) && (options?.enabled ?? true),
    ...options
  });
}

export function useImportMemories() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: MemoryImportRequest) => memoryWorkbenchApi.importItems(body),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.memoryWorkbench.all });
    }
  });
}

export function usePushMemories() {
  const client = useQueryClient();
  return useMutation<MemoryPluginPushResponse, ApiError, { ids: string[]; pluginId?: string }>({
    mutationFn: ({ ids, pluginId }) => memoryWorkbenchApi.pluginPush(ids, pluginId),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.memoryWorkbench.all });
    }
  });
}

export function useSearchMemories() {
  return useMutation<MemoryPluginSearchResponse, ApiError, MemoryPluginSearchRequest>({
    mutationFn: memoryWorkbenchApi.pluginSearch
  });
}
