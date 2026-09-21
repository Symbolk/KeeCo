import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { selfCoreMemoryApi } from '../api/endpoints';
import type { ApiError } from '../api/errors';
import type {
  SelfCoreMemoryUserView,
  SelfCoreMemoryView,
  UpdateSelfCoreMemoryRequest
} from '../api/types';
import { queryKeys } from './queryKeys';

type QueryOptions<T> = Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>;

export function useSelfCoreMemory(options?: QueryOptions<SelfCoreMemoryView>) {
  return useQuery<SelfCoreMemoryView, ApiError>({
    queryKey: queryKeys.selfCoreMemory.document,
    queryFn: selfCoreMemoryApi.get,
    ...options
  });
}

export function useUpdateSelfCoreMemory() {
  const queryClient = useQueryClient();
  return useMutation<SelfCoreMemoryUserView, ApiError, UpdateSelfCoreMemoryRequest>({
    mutationFn: selfCoreMemoryApi.update,
    onSuccess: (document) => {
      queryClient.setQueryData<SelfCoreMemoryView>(queryKeys.selfCoreMemory.document, (current) =>
        current ? { ...current, user: document } : current
      );
    }
  });
}
