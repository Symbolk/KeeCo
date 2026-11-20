import { useAssetDisplay } from '@keeco/shared/assetLocalization';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions
} from '@tanstack/react-query';
import type {
  AgentCatalogView,
  AgentGrant,
  AgentLaunchResult,
  AgentReleaseProjection,
  ApiError,
  AvailableAgentGrant,
  CreateAgentGrantRequest,
  TenantAgentAdminView,
  UpdateAgentGrantRequest,
  UpgradeAgentGrantRequest
} from '@keeco/shared/api';
import { agentCenterApi } from '@keeco/plugins/builtin/agents/client/api/endpoints';
import { useHostFeature } from '@keeco/shared/host/useHostFeature';
import { queryKeys } from '@keeco/shared/hooks/queryKeys';
import { unwrap, type QueryOpts } from '@keeco/shared/hooks/querySupport';

// ---- Agent catalog and grants ----

export function useAgentReleaseCatalog(
  search?: string,
  options?: QueryOpts<AgentReleaseProjection[]>
) {
  const params = { search: search?.trim() || undefined };
  const displayAsset = useAssetDisplay();
  return useQuery<AgentReleaseProjection[], ApiError>({
    queryKey: queryKeys.agentCenter.releaseCatalog(params),
    queryFn: async () => unwrap(await agentCenterApi.listReleaseCatalog(params)),
    select: (data) => data.map(displayAsset),
    ...options
  });
}

export function useTenantAgentGrants(search?: string, options?: QueryOpts<AvailableAgentGrant[]>) {
  const params = { search: search?.trim() || undefined };
  return useQuery<AvailableAgentGrant[], ApiError>({
    queryKey: queryKeys.agentCenter.tenantGrants(params),
    queryFn: async () => unwrap(await agentCenterApi.listTenantGrants(params)),
    ...options
  });
}

export function useSelfAgentGrants(search?: string, options?: QueryOpts<AvailableAgentGrant[]>) {
  const params = { search: search?.trim() || undefined };
  return useQuery<AvailableAgentGrant[], ApiError>({
    queryKey: queryKeys.agentCenter.selfGrants(params),
    queryFn: async () => unwrap(await agentCenterApi.listSelfGrants(params)),
    ...options
  });
}

export function useCreateAgentGrant(
  options?: UseMutationOptions<
    AgentGrant,
    ApiError,
    { releaseId: string; body: CreateAgentGrantRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<AgentGrant, ApiError, { releaseId: string; body: CreateAgentGrantRequest }>({
    ...options,
    mutationFn: ({ releaseId, body }) => agentCenterApi.createGrant(releaseId, body),
    onSuccess: (data, variables, context, mutationContext) => {
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.tenantAll });
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.selfAll });
      options?.onSuccess?.(data, variables, context, mutationContext);
    }
  });
}

export function useUpdateAgentGrant(
  options?: UseMutationOptions<
    AgentGrant,
    ApiError,
    { grantId: string; body: UpdateAgentGrantRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<AgentGrant, ApiError, { grantId: string; body: UpdateAgentGrantRequest }>({
    ...options,
    mutationFn: ({ grantId, body }) => agentCenterApi.updateGrant(grantId, body),
    onSuccess: (data, variables, context, mutationContext) => {
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.tenantAll });
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.selfAll });
      options?.onSuccess?.(data, variables, context, mutationContext);
    }
  });
}

export function useUpgradeAgentGrant(
  options?: UseMutationOptions<
    AgentGrant,
    ApiError,
    { grantId: string; body: UpgradeAgentGrantRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<AgentGrant, ApiError, { grantId: string; body: UpgradeAgentGrantRequest }>({
    ...options,
    mutationFn: ({ grantId, body }) => agentCenterApi.upgradeGrant(grantId, body),
    onSuccess: (data, variables, context, mutationContext) => {
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.tenantAll });
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.selfAll });
      options?.onSuccess?.(data, variables, context, mutationContext);
    }
  });
}

export function useAgentCatalog(search?: string, options?: QueryOpts<AgentCatalogView[]>) {
  const available = useHostFeature('agentCatalog');
  const params = { search: search?.trim() || undefined };
  const displayAsset = useAssetDisplay();
  return useQuery<AgentCatalogView[], ApiError>({
    queryKey: queryKeys.agentCenter.selfAgents(params),
    queryFn: async () => unwrap(await agentCenterApi.listSelfAgents(params)),
    select: (data) => data.map(displayAsset),
    ...options,
    enabled: available ? options?.enabled : false
  });
}

export function useLaunchAgent(options?: UseMutationOptions<AgentLaunchResult, ApiError, string>) {
  const qc = useQueryClient();
  return useMutation<AgentLaunchResult, ApiError, string>({
    mutationFn: (id) => agentCenterApi.launch(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.selfAll });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useTenantAgentCenterAgents(
  search?: string,
  options?: QueryOpts<TenantAgentAdminView[]>
) {
  const params = { search: search?.trim() || undefined };
  return useQuery<TenantAgentAdminView[], ApiError>({
    queryKey: queryKeys.agentCenter.tenantAgents(params),
    queryFn: async () => unwrap(await agentCenterApi.listTenantAgents(params)),
    ...options
  });
}
