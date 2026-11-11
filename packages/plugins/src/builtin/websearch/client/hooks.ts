import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions
} from '@tanstack/react-query';
import type {
  ApiError,
  AuditEntry,
  ListResponse,
  UpdateWebSearchPolicyRequest,
  WebSearchOverview,
  WebSearchTenantPolicy
} from '@keeco/shared/api';
import { websearchApi } from '@keeco/plugins/builtin/websearch/client/api/endpoints';
import { queryKeys } from '@keeco/shared/hooks/queryKeys';
import { type QueryOpts } from '@keeco/shared/hooks/querySupport';

// ---- WebSearch gateway ----

export function useWebSearchPolicy(
  scope: string | null,
  options?: QueryOpts<WebSearchTenantPolicy>
) {
  return useQuery<WebSearchTenantPolicy, ApiError>({
    queryKey: [...queryKeys.websearch.policy, scope],
    queryFn: async () => await websearchApi.getPolicy(),
    ...options
  });
}

export function useWebSearchOverview(scope: string | null, options?: QueryOpts<WebSearchOverview>) {
  return useQuery<WebSearchOverview, ApiError>({
    queryKey: [...queryKeys.websearch.overview, scope],
    queryFn: async () => await websearchApi.getOverview(),
    ...options
  });
}

export function useUpdateWebSearchPolicy(
  scope: string | null,
  options?: UseMutationOptions<WebSearchTenantPolicy, ApiError, UpdateWebSearchPolicyRequest>
) {
  const qc = useQueryClient();
  const { onSuccess, ...rest } = options ?? {};
  return useMutation<WebSearchTenantPolicy, ApiError, UpdateWebSearchPolicyRequest>({
    ...rest,
    mutationFn: async (body) => await websearchApi.updatePolicy(body),
    onSuccess: (...args) => {
      qc.setQueryData([...queryKeys.websearch.policy, scope], args[0]);
      qc.invalidateQueries({ queryKey: ['websearch', 'audit'] });
      onSuccess?.(...args);
    }
  });
}

export function useWebSearchAudit(
  scope: string | null,
  offset: number,
  options?: QueryOpts<ListResponse<AuditEntry>>
) {
  return useQuery<ListResponse<AuditEntry>, ApiError>({
    queryKey: ['websearch', 'audit', scope, offset],
    queryFn: () => websearchApi.audit(offset),
    ...options
  });
}
