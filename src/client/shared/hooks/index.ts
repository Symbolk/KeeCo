/**
 * TanStack Query hooks per resource (H2). Each resource exposes a query hook
 * for reads and a mutation hook for writes; mutations invalidate the matching
 * query key so lists refresh without manual refetch.
 *
 * The hooks live in @tlaic/shared so both admin and employee apps
 * consume the same data layer. Apps supply their own QueryClientProvider
 * (already wired in main.tsx).
 */
import {
  useMutation,
  useQuery,
  useQueries,
  useQueryClient,
  type QueryClient,
  type UseMutationOptions,
  type UseQueryOptions
} from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { discoveredComposerModel, type ComposerExecutionModel } from './composerModelDiscovery';
import {
  aaasApi,
  agentExecutionsApi,
  channelBindingsApi,
  agentCenterApi,
  auditApi,
  authApi,
  agentApi,
  billingApi,
  catalogApi,
  defaultInitialPasswordApi,
  enterpriseAuthApi,
  identityGovernanceApi,
  gatewayAPIKeysApi,
  gatewaySecurityApi,
  grantsApi,
  loginEventsApi,
  loginHostsApi,
  modelAssetsApi,
  notificationsApi,
  observabilityApi,
  collaborationRunsApi,
  opsApi,
  runtimeExecutionsApi,
  sandboxApi,
  platformModelSpecsApi,
  pluginMarketApi,
  pluginConfigurationsApi,
  providersApi,
  quotaApi,
  collaborationDefaultsApi,
  collaborationPluginCatalogApi,
  collaborationsApi,
  mattersApi,
  runtimeModelPreferenceApi,
  selfMaasCatalogApi,
  selfMaasModelAssetsApi,
  selfMaasProvidersApi,
  serviceAccountsApi,
  tagsApi,
  selfModelsApi,
  tenantSkillsApi,
  selfSkillsApi,
  tenantsApi,
  usageApi,
  usersApi,
  websearchApi
} from '../api';
import { asrSettingsApi } from '../api/asrSettings';
import type { AsrSettings, UpdateAsrSettingsRequest } from '../api/asrSettings';
import { getAgentAttachment, uploadAgentAttachment } from '../api/agentAttachments';
import { subscribeCollaborationEvents } from '../api/collaborationChannel';
import {
  cancelCollaborationRun,
  appendCollaborationInput,
  compactCollaborationContext,
  pauseCollaborationRun,
  continueCollaborationRun,
  interruptCollaborationRun,
  resumeCollaborationRun,
  retryCollaborationRun,
  startCollaborationRun,
  sendCollaborationMessage,
  type CollaborationMessageResult,
  type SendCollaborationMessageRequest,
  decideCollaborationRunApproval,
  provideCollaborationRunInput,
  observeCollaborationRuntimeStatus,
  subscribeCollaboration,
  primeCollaborationRun,
  type CollaborationRunLifecycleEvent,
  type CollaborationContextCompactionResult,
  type CollaborationRunPlanningProgress,
  type CollaborationRunHandlers,
  type AppendCollaborationInputRequest,
  type CollaborationInputReceipt,
  type CollaborationRuntimeStatus
} from '../api/collaborationRuntime';
export * from './agentLifecycle';
export * from './automation';
export * from './conversion';
export * from './knowledge';
export * from './memoryWorkbench';
export * from './selfCoreMemory';
export { queryKeys } from './queryKeys';
import type {
  AgentLaunchResult,
  AnswerWorkflowQuestionRequest,
  DecideWorkflowHumanTaskRequest,
  SignalWorkflowExecutionRequest,
  TriggerWorkflowExecutionRequest,
  TriggerAgentExecutionRequest,
  ResolveUnknownWorkflowEffectRequest,
  UnknownWorkflowEffectResolutionCandidate,
  WorkflowEffectResolutionView,
  WorkflowExecutionObservationView,
  WorkflowExecutionResultView,
  WorkflowExecutionView,
  AgentExecutionObservationView,
  AgentExecutionResultView,
  AgentExecutionView,
  ExecutionPluginCatalogView,
  ReviseExecutionPluginsRequest,
  StartCollaborationRunRequest,
  DecideCollaborationRunApprovalRequest,
  ProvideCollaborationRunInputRequest,
  CollaborationStateView,
  CollaborationSummaryView,
  MatterView,
  MatterListParams,
  MatterListResponse,
  MatterFactView,
  MatterImpactView,
  MatterReentryCursorView,
  MatterReentrySectionView,
  MatterRelationView,
  MatterMessageAssignmentView,
  MatterMemberView,
  MatterGoalBindingView,
  BindMatterGoalRequest,
  ReviseMatterGoalBindingRequest,
  CancelMatterGoalBindingRequest,
  CollaborationMatterBindingView,
  CollaborationMatterContextView,
  CreateMatterRequest,
  UpdateMatterRequest,
  CompleteMatterRequest,
  MatterMemoryView,
  UpdateMatterMemoryRequest,
  MatterEventView,
  MatterStatsView,
  MatterDocumentsResponse,
  UpdateMatterWorkspaceRequest,
  MatterWorkspaceUpdateResponse,
  CollaborationUsageView,
  CollaborationRunView,
  CollaborationRuntimePluginsView,
  CollaborationMemoryDocumentView,
  CollaborationMemoryView,
  UpdateCollaborationMemoryRequest,
  ReviseCollaborationPluginsRequest,
  ReviseCollaborationPluginsResult,
  CollaboratorView,
  AgentAttachmentView,
  WorkflowHumanTaskView,
  WorkflowWaitSubscriptionView,
  APIKeyGovernanceView,
  AaaSAvailableGrant,
  AaaSAgentGrant,
  AaaSReleaseProjection,
  CreateAgentGrantRequest,
  UpdateAgentGrantRequest,
  UpgradeAgentGrantRequest,
  InstallSandboxAgentPackageRequest,
  InstallSandboxAgentPackageResult,
  AaasAgentView,
  AaasAgentRequestView,
  ApiError,
  AuditEntry,
  AuditQueryParams,
  WebSearchOverview,
  WebSearchTenantPolicy,
  UpdateWebSearchPolicyRequest,
  AuthorizedModel,
  AuthorizedModelAuthoringView,
  AuthorizedModelRevisionView,
  BillingCalibration,
  CatalogView,
  CreateCatalogRequest,
  CreateGatewayAPIKeyRequest,
  CreateGatewayAPIKeyResponse,
  CreateTenantAPIKeyRequest,
  CreateGrantRequest,
  CreateAaasAgentRequest,
  CreateProviderRequest,
  CreateTenantRequest,
  CreateUserRequest,
  CreateUserResponse,
  DefaultInitialPasswordStatus,
  AppNotificationView,
  AppNotificationsResponse,
  EnterpriseAuthProvider,
  EnterpriseAuthSettings,
  ExchangeRate,
  GatewayAPIKeyPurpose,
  GatewayAPIKeyView,
  GatewaySecurityPolicyView,
  UpdateGatewaySecurityPolicyRequest,
  GlobalTagStatus,
  GlobalTagType,
  GlobalTagView,
  CreateGlobalTagRequest,
  GrantView,
  ImportProviderBillRequest,
  ListResponse,
  LoginEventDTO,
  LoginEventQuery,
  LoginRequest,
  LoginResponse,
  MemberDeliveryResponse,
  MemberDeactivationImpact,
  MemberImportRequest,
  MemberImportResult,
  MembersGovernanceView,
  MeResponse,
  ModelProtocol,
  ModelSpecView,
  UpsertModelSpecRequest,
  NotificationChannelType,
  ObservabilityAlertActionRequest,
  ObservabilityScope,
  ObservabilitySummary,
  CollaborationDefaultsView,
  CollaborationPluginCatalogView,
  RuntimeModelPreferenceView,
  OpsActionRequest,
  OpsActionResult,
  OpsCapacitySchedulingPage,
  OpsInstancesRuntimePage,
  OpsObservabilityAlertsPage,
  OpsRuntimeEventsPage,
  SandboxDetail,
  SandboxDiagnosticBundle,
  SandboxFleetOperationPlan,
  SandboxFleetPage,
  SandboxRepairPreview,
  WorkspaceSandboxStatus,
  AgentConversation,
  AgentConversationDetail,
  AgentMessage,
  AgentRuntimeConfig,
  CreateAgentConversationRequest,
  CreateAgentMessageRequest,
  UpdateAgentConversationRequest,
  ProviderBill,
  ProviderProtocolCheckEvidence,
  ProviderProtocolCheckResult,
  ProviderRouteMutationRequest,
  ProviderRouteView,
  ProviderView,
  DiscoverProviderModelsResponse,
  ProtocolSpecView,
  ProtocolRouteGraph,
  ProtocolRouteGraphVerifyResult,
  SelfMaasCatalogView,
  SelfMaasProviderView,
  QuotaActionRequest,
  MonthlyQuota,
  QuotaPolicy,
  QuotaRisk,
  QuotaUsageResetRequest,
  RotateTenantAPIKeyRequest,
  RoleGovernanceView,
  SSOCertificateRotationResult,
  SSOGovernanceView,
  SSOTestResult,
  SSOSyncDryRunResult,
  OrgSyncResult,
  OrgSyncStrategy,
  ServiceAccountView,
  SetAgentFavoriteRequest,
  SetAgentFavoriteResult,
  SyncExchangeRateRequest,
  SuspendTenantRequest,
  TableQueryParams,
  TeamGovernanceNode,
  TeamMembersRequest,
  TeamRequest,
  TenantAgentAdminView,
  TenantAPIKeyCreatedResponse,
  TenantAPIKeyView,
  TenantDTO,
  TenantGovernanceConfig,
  ExactOfferRef,
  PluginCatalogFilters,
  PluginCatalogPage,
  PluginOfferDetail,
  InstalledPluginPackage,
  PluginLifecycleOperation,
  PluginActivationLeaseControl,
  InstallPluginRequest,
  ActivatePluginRequest,
  RevokePluginActivationRequest,
  PluginConfigurationTarget,
  PluginConfigurationView,
  PluginConfigurationValidation,
  PluginConfigurationWrite,
  TenantQuota,
  TenantSkillView,
  CreateTenantSkillRequest,
  CreateTenantSkillRevisionRequest,
  RevokeTenantSkillRevisionRequest,
  OpenSkillMarketView,
  SearchSkillImportsRequest,
  SkillImportListingView,
  SkillImportPreviewView,
  SkillImportRequest,
  SkillImportResultView,
  SkillAssetMetadataView,
  TenantSkillRevisionRevocationView,
  TenantSkillRevisionView,
  UpdateCatalogRequest,
  UpdateGlobalTagRequest,
  UpdateEnterpriseAuthSettingsRequest,
  PlatformEnterpriseOAuthSettings,
  UpdatePlatformEnterpriseOAuthRequest,
  PublicLoginConfig,
  LoginHost,
  CreateLoginHostRequest,
  UpdateLoginHostRequest,
  UpdateRuntimeModelPreferenceRequest,
  HostOAuthProvider,
  HostOAuthSettings,
  UpdateHostOAuthRequest,
  UpdateProviderRequest,
  UpdateTenantRequest,
  UpdateTenantGovernanceConfigRequest,
  UpdateTenantQuotaRequest,
  UpsertServiceAccountRequest,
  UpsertNotificationChannelRequest,
  UpsertQuotaPolicyRequest,
  UpdateUserRolesRequest,
  UpdateUserRolesResponse,
  GatewayRequestTrace,
  GatewayRequestTraceList,
  GatewayRequestTraceQuery,
  GatewayRequestTraceStatistics,
  GatewayLLMContextPage,
  GatewayLLMContextQuery,
  UsageExportDetail,
  UsageExportJob,
  UsageQueryParams,
  UsageRecalculationJob,
  ExternalIdentityListResponse,
  UsageStatisticsMeta,
  UsageSummary,
  UserDTO,
  UserSecurityResult
} from '../api';
import { queryKeys } from './queryKeys';
import { mergeCollaborationStateHistory } from './collaborationStateHistory';

// ---- helpers ----

/** Unwrap the `{data: [...]}` list envelope into a plain array (default []). */
function unwrap<T>(res: ListResponse<T> | undefined): T[] {
  return res?.data ?? [];
}

type QueryOpts<T> = Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>;

interface SelfModelsQueryOpts extends QueryOpts<AuthorizedModel[]> {
  scopeKey?: string;
}

function withFallbackPagination<T>(
  res: ListResponse<T>,
  params?: TableQueryParams
): ListResponse<T> {
  if (res.pagination) return res;
  return {
    data: res.data ?? [],
    pagination: {
      current: params?.page ?? 1,
      pageSize: params?.pageSize ?? res.data?.length ?? 0,
      total: res.total ?? res.data?.length ?? 0
    }
  };
}

// ---- Auth ----

export function useLogin() {
  return useMutation<LoginResponse, ApiError, LoginRequest>({
    mutationFn: (body) => authApi.login(body)
  });
}

/**
 * Current operator identity. Uses center /me (works for both system_admin and
 * tenant_admin since the token encodes the tenant). tolerate401 so an expired
 * token during bootstrap doesn't wipe the session before React can react.
 */
export function useMe(options?: QueryOpts<MeResponse>) {
  return useQuery<MeResponse, ApiError>({
    queryKey: queryKeys.auth.me,
    queryFn: () => authApi.me(),
    staleTime: 60_000,
    retry: false,
    ...options
  });
}

export function useSelfProfile(options?: QueryOpts<MeResponse>) {
  return useQuery<MeResponse, ApiError>({
    queryKey: queryKeys.auth.selfProfile,
    queryFn: () => authApi.selfProfile(),
    staleTime: 60_000,
    retry: false,
    ...options
  });
}

// ---- AaaS self-service ----

export function useAgentReleaseCatalog(
  search?: string,
  options?: QueryOpts<AaaSReleaseProjection[]>
) {
  const params = { search: search?.trim() || undefined };
  return useQuery<AaaSReleaseProjection[], ApiError>({
    queryKey: queryKeys.agentCenter.releaseCatalog(params),
    queryFn: async () => unwrap(await agentCenterApi.listReleaseCatalog(params)),
    ...options
  });
}

export function useTenantAgentGrants(search?: string, options?: QueryOpts<AaaSAvailableGrant[]>) {
  const params = { search: search?.trim() || undefined };
  return useQuery<AaaSAvailableGrant[], ApiError>({
    queryKey: queryKeys.agentCenter.tenantGrants(params),
    queryFn: async () => unwrap(await agentCenterApi.listTenantGrants(params)),
    ...options
  });
}

export function useSelfAgentGrants(search?: string, options?: QueryOpts<AaaSAvailableGrant[]>) {
  const params = { search: search?.trim() || undefined };
  return useQuery<AaaSAvailableGrant[], ApiError>({
    queryKey: queryKeys.agentCenter.selfGrants(params),
    queryFn: async () => unwrap(await agentCenterApi.listSelfGrants(params)),
    ...options
  });
}

/** @deprecated Use useTenantAgentGrants. */
export const useTenantAgentInstallations = useTenantAgentGrants;
/** @deprecated Use useSelfAgentGrants. */
export const useSelfAgentInstallations = useSelfAgentGrants;

export function useInstallSandboxAgentPackage(
  options?: UseMutationOptions<
    InstallSandboxAgentPackageResult,
    ApiError,
    { packageKey: string; body: InstallSandboxAgentPackageRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    InstallSandboxAgentPackageResult,
    ApiError,
    { packageKey: string; body: InstallSandboxAgentPackageRequest }
  >({
    ...options,
    mutationFn: async ({ packageKey, body }) => {
      const response = await agentCenterApi.installSandboxPackage(packageKey, body);
      return response.data;
    },
    onSuccess: (data, variables, context, mutationContext) => {
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.tenantAll });
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.selfAll });
      qc.invalidateQueries({ queryKey: queryKeys.agentLifecycle.agents });
      options?.onSuccess?.(data, variables, context, mutationContext);
    }
  });
}

export function useCreateAgentGrant(
  options?: UseMutationOptions<
    AaaSAgentGrant,
    ApiError,
    { releaseId: string; body: CreateAgentGrantRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    AaaSAgentGrant,
    ApiError,
    { releaseId: string; body: CreateAgentGrantRequest }
  >({
    ...options,
    mutationFn: ({ releaseId, body }) => agentCenterApi.createGrant(releaseId, body),
    onSuccess: (data, variables, context, mutationContext) => {
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.tenantAll });
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.selfAll });
      options?.onSuccess?.(data, variables, context, mutationContext);
    }
  });
}

/** @deprecated Use useCreateAgentGrant. */
export const useInstallAgentRelease = useCreateAgentGrant;

export function useUpdateAgentGrant(
  options?: UseMutationOptions<
    AaaSAgentGrant,
    ApiError,
    { grantId: string; body: UpdateAgentGrantRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<AaaSAgentGrant, ApiError, { grantId: string; body: UpdateAgentGrantRequest }>({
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
    AaaSAgentGrant,
    ApiError,
    { grantId: string; body: UpgradeAgentGrantRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<AaaSAgentGrant, ApiError, { grantId: string; body: UpgradeAgentGrantRequest }>(
    {
      ...options,
      mutationFn: ({ grantId, body }) => agentCenterApi.upgradeGrant(grantId, body),
      onSuccess: (data, variables, context, mutationContext) => {
        qc.invalidateQueries({ queryKey: queryKeys.agentCenter.tenantAll });
        qc.invalidateQueries({ queryKey: queryKeys.agentCenter.selfAll });
        options?.onSuccess?.(data, variables, context, mutationContext);
      }
    }
  );
}

/** @deprecated Use useUpdateAgentGrant. */
export function useUpdateAgentInstallation(
  options?: UseMutationOptions<
    AaaSAgentGrant,
    ApiError,
    { installationId: string; body: UpdateAgentGrantRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    AaaSAgentGrant,
    ApiError,
    { installationId: string; body: UpdateAgentGrantRequest }
  >({
    ...options,
    mutationFn: ({ installationId, body }) => agentCenterApi.updateGrant(installationId, body),
    onSuccess: (data, variables, context, mutationContext) => {
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.tenantAll });
      qc.invalidateQueries({ queryKey: queryKeys.agentCenter.selfAll });
      options?.onSuccess?.(data, variables, context, mutationContext);
    }
  });
}

export function useAaasAgents(search?: string, options?: QueryOpts<AaasAgentView[]>) {
  const params = { search: search?.trim() || undefined };
  return useQuery<AaasAgentView[], ApiError>({
    queryKey: queryKeys.agentCenter.selfAgents(params),
    queryFn: async () => unwrap(await aaasApi.listAgents(params)),
    ...options
  });
}

export function useAaasMineAgents(search?: string, options?: QueryOpts<AaasAgentView[]>) {
  const params = { search: search?.trim() || undefined };
  return useQuery<AaasAgentView[], ApiError>({
    queryKey: queryKeys.agentCenter.selfMineAgents(params),
    queryFn: async () => unwrap(await aaasApi.listMineAgents(params)),
    ...options
  });
}

export function useAaasDiscoverAgents(search?: string, options?: QueryOpts<AaasAgentView[]>) {
  const params = { search: search?.trim() || undefined };
  return useQuery<AaasAgentView[], ApiError>({
    queryKey: queryKeys.agentCenter.selfDiscoverAgents(params),
    queryFn: async () => unwrap(await aaasApi.listDiscoverAgents(params)),
    ...options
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

export function useRuntimeExecutions(
  params?: { runtimeRevisionId?: string; status?: string; limit?: number },
  options?: QueryOpts<WorkflowExecutionView[]>
) {
  return useQuery<WorkflowExecutionView[], ApiError>({
    queryKey: queryKeys.runtimeExecutions.list(params),
    queryFn: async () => (await runtimeExecutionsApi.list(params)).items,
    refetchInterval: 5_000,
    ...options
  });
}

export function useRuntimeExecution(
  executionId: string | undefined,
  options?: QueryOpts<WorkflowExecutionView>
) {
  return useQuery<WorkflowExecutionView, ApiError>({
    queryKey: queryKeys.runtimeExecutions.detail(executionId ?? 'unresolved'),
    queryFn: () => runtimeExecutionsApi.get(executionId ?? ''),
    refetchInterval: 1_000,
    ...options,
    enabled: Boolean(executionId) && (options?.enabled ?? true)
  });
}

export function useRuntimeExecutionResult(
  executionId: string | undefined,
  options?: QueryOpts<WorkflowExecutionResultView>
) {
  return useQuery<WorkflowExecutionResultView, ApiError>({
    queryKey: queryKeys.runtimeExecutions.result(executionId ?? 'unresolved'),
    queryFn: () => runtimeExecutionsApi.getResult(executionId ?? ''),
    ...options,
    enabled: Boolean(executionId) && (options?.enabled ?? true)
  });
}

export function useTriggerRuntimeExecution(
  options?: UseMutationOptions<WorkflowExecutionView, ApiError, TriggerWorkflowExecutionRequest>
) {
  const qc = useQueryClient();
  return useMutation<WorkflowExecutionView, ApiError, TriggerWorkflowExecutionRequest>({
    ...options,
    mutationFn: (body) => runtimeExecutionsApi.trigger(body),
    onSuccess: (...args) => {
      qc.setQueryData(queryKeys.runtimeExecutions.detail(args[0].id), args[0]);
      qc.invalidateQueries({ queryKey: queryKeys.runtimeExecutions.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useCancelRuntimeExecution(
  options?: UseMutationOptions<
    WorkflowExecutionView,
    ApiError,
    { executionId: string; expectedVersion: number }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    WorkflowExecutionView,
    ApiError,
    { executionId: string; expectedVersion: number }
  >({
    ...options,
    mutationFn: ({ executionId, expectedVersion }) =>
      runtimeExecutionsApi.cancel(executionId, expectedVersion),
    onSuccess: (...args) => {
      qc.setQueryData(queryKeys.runtimeExecutions.detail(args[0].id), args[0]);
      qc.invalidateQueries({
        queryKey: queryKeys.runtimeExecutions.observation(args[0].id)
      });
      qc.invalidateQueries({ queryKey: queryKeys.runtimeExecutions.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useRuntimeExecutionObservation(
  executionId: string | undefined,
  options?: QueryOpts<WorkflowExecutionObservationView>
) {
  return useQuery<WorkflowExecutionObservationView, ApiError>({
    queryKey: queryKeys.runtimeExecutions.observation(executionId ?? 'unresolved'),
    queryFn: () => runtimeExecutionsApi.getObservation(executionId ?? ''),
    refetchInterval: 5_000,
    ...options,
    enabled: Boolean(executionId) && (options?.enabled ?? true)
  });
}

export function useUnknownEffectResolutionCandidate(
  executionId: string | undefined,
  effectId: string | undefined,
  options?: QueryOpts<UnknownWorkflowEffectResolutionCandidate>
) {
  return useQuery<UnknownWorkflowEffectResolutionCandidate, ApiError>({
    queryKey: queryKeys.runtimeExecutions.unknownEffectResolutionCandidate(
      executionId ?? 'unresolved',
      effectId ?? 'unresolved'
    ),
    queryFn: () =>
      runtimeExecutionsApi.getUnknownEffectResolutionCandidate(executionId ?? '', effectId ?? ''),
    ...options,
    enabled: Boolean(executionId && effectId) && (options?.enabled ?? true)
  });
}

export function useResolveUnknownEffect(
  options?: UseMutationOptions<
    WorkflowEffectResolutionView,
    ApiError,
    { executionId: string; body: ResolveUnknownWorkflowEffectRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    WorkflowEffectResolutionView,
    ApiError,
    { executionId: string; body: ResolveUnknownWorkflowEffectRequest }
  >({
    ...options,
    mutationFn: ({ executionId, body }) =>
      runtimeExecutionsApi.resolveUnknownEffect(executionId, body),
    onSuccess: (...args) => {
      const { executionId } = args[1];
      qc.invalidateQueries({
        queryKey: queryKeys.runtimeExecutions.observation(executionId)
      });
      qc.invalidateQueries({
        queryKey: queryKeys.runtimeExecutions.detail(executionId)
      });
      qc.invalidateQueries({ queryKey: queryKeys.runtimeExecutions.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useAgentExecution(
  executionId: string | undefined,
  options?: QueryOpts<AgentExecutionView>
) {
  return useQuery<AgentExecutionView, ApiError>({
    queryKey: queryKeys.agentExecutions.detail(executionId ?? 'unresolved'),
    queryFn: () => agentExecutionsApi.get(executionId ?? ''),
    refetchInterval: 1_000,
    ...options,
    enabled: Boolean(executionId) && (options?.enabled ?? true)
  });
}

export function useAgentExecutionPlugins(
  executionId: string | undefined,
  options?: QueryOpts<ExecutionPluginCatalogView>
) {
  return useQuery<ExecutionPluginCatalogView, ApiError>({
    queryKey: queryKeys.agentExecutions.plugins(executionId ?? 'unresolved'),
    queryFn: () => agentExecutionsApi.getPlugins(executionId ?? ''),
    staleTime: 30_000,
    ...options,
    enabled: Boolean(executionId) && (options?.enabled ?? true)
  });
}

export function useReviseAgentExecutionPlugins(
  options?: UseMutationOptions<ExecutionPluginCatalogView, ApiError, ReviseExecutionPluginsRequest>
) {
  const qc = useQueryClient();
  return useMutation<ExecutionPluginCatalogView, ApiError, ReviseExecutionPluginsRequest>({
    ...options,
    mutationFn: (body) => agentExecutionsApi.revisePlugins(body),
    onSuccess: (...args) => {
      const body = args[1];
      qc.setQueryData(queryKeys.agentExecutions.plugins(body.executionId), args[0]);
      options?.onSuccess?.(...args);
    },
    onError: (...args) => {
      const body = args[1];
      void qc.invalidateQueries({
        queryKey: queryKeys.agentExecutions.plugins(body.executionId)
      });
      options?.onError?.(...args);
    }
  });
}

function retryableCollaborationRead(error: ApiError): boolean {
  return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
}

export function useCollaborationRun(
  collaborationId: string | undefined,
  runId: string | undefined,
  options?: QueryOpts<CollaborationRunView>,
  stream?: Pick<CollaborationRunHandlers, 'onRun' | 'onProgress' | 'onLifecycle'>
) {
  const qc = useQueryClient();
  const streamRef = useRef(stream);
  streamRef.current = stream;
  const enabled = Boolean(collaborationId && runId) && (options?.enabled ?? true);
  const query = useQuery<CollaborationRunView, ApiError>({
    queryKey: queryKeys.collaborationRuns.run(
      collaborationId ?? 'unresolved',
      runId ?? 'unresolved'
    ),
    queryFn: async () =>
      primeCollaborationRun(await collaborationRunsApi.run(collaborationId ?? '', runId ?? '')),
    ...options,
    // The durable REST projection is the liveness safety net for a connected
    // socket whose subscription or projection worker stopped producing events.
    // The backend remains authoritative; polling stops at its terminal state.
    refetchInterval: (current) => {
      const error = current.state.error;
      if (error && !retryableCollaborationRead(error)) return false;
      if (error) return 5_000;
      return current.state.data && current.state.data.presentation.lifecycle !== 'terminal'
        ? 5_000
        : false;
    },
    enabled
  });
  useEffect(() => {
    if (query.data) primeCollaborationRun(query.data);
  }, [query.data]);
  const terminalRunId =
    query.data?.presentation.lifecycle === 'terminal' ? query.data.runId : undefined;
  useEffect(() => {
    if (!collaborationId || !terminalRunId) return;
    // A Run can reach terminal state through the REST liveness poll without a
    // final socket event. Refresh the collaboration ledger for both paths.
    void qc.invalidateQueries({
      queryKey: queryKeys.collaborationRuns.usage(collaborationId)
    });
  }, [collaborationId, qc, terminalRunId]);
  useEffect(() => {
    if (!collaborationId || !runId || !enabled) return undefined;
    const controller = new AbortController();
    void subscribeCollaboration(collaborationId, controller.signal, {
      onRun: (run) => {
        qc.setQueryData(queryKeys.collaborationRuns.run(collaborationId, run.runId), run);
        streamRef.current?.onRun?.(run);
        if (run.runId === runId && run.presentation.lifecycle === 'terminal') {
          void qc.invalidateQueries({
            queryKey: queryKeys.collaborationRuns.usage(collaborationId)
          });
        }
      },
      onProgress: (progress) => {
        if (!progress.runId || progress.runId === runId) {
          streamRef.current?.onProgress?.(progress);
        }
      },
      onLifecycle: (event) => {
        if (!event.runId || event.runId === runId) {
          streamRef.current?.onLifecycle?.(event);
        }
      }
    });
    return () => controller.abort();
  }, [runId, enabled, qc, collaborationId]);
  return query;
}

export function useCollaborationPlugins(
  collaborationId: string | undefined,
  runId: string | undefined,
  options?: QueryOpts<CollaborationRuntimePluginsView>
) {
  return useQuery<CollaborationRuntimePluginsView, ApiError>({
    queryKey: queryKeys.collaborationRuns.plugins(
      collaborationId ?? 'unresolved',
      runId ?? 'unresolved'
    ),
    queryFn: () => collaborationRunsApi.plugins(collaborationId ?? '', runId ?? ''),
    staleTime: 2_000,
    ...options,
    enabled: Boolean(collaborationId && runId) && (options?.enabled ?? true)
  });
}

export function useReviseCollaborationPlugins(
  options?: UseMutationOptions<
    ReviseCollaborationPluginsResult,
    ApiError,
    ReviseCollaborationPluginsRequest
  >
) {
  const qc = useQueryClient();
  return useMutation<ReviseCollaborationPluginsResult, ApiError, ReviseCollaborationPluginsRequest>(
    {
      ...options,
      mutationFn: (body) => collaborationRunsApi.revisePlugins(body),
      onSuccess: (...args) => {
        const result = args[0];
        qc.setQueryData<CollaborationRuntimePluginsView>(
          queryKeys.collaborationRuns.plugins(result.collaborationId, result.runId),
          (current) =>
            current
              ? {
                  ...current,
                  groups: current.groups.map((group) =>
                    group.stepId === result.group.stepId ? result.group : group
                  )
                }
              : current
        );
        options?.onSuccess?.(...args);
      },
      onError: (...args) => {
        const body = args[1];
        void qc.invalidateQueries({
          queryKey: queryKeys.collaborationRuns.plugins(body.collaborationId, body.runId)
        });
        options?.onError?.(...args);
      }
    }
  );
}

export function useCollaborationRuntimeStatus(enabled = true): CollaborationRuntimeStatus {
  const [status, setStatus] = useState<CollaborationRuntimeStatus>('disconnected');
  useEffect(() => {
    if (!enabled) {
      setStatus('disconnected');
      return undefined;
    }
    return observeCollaborationRuntimeStatus(setStatus);
  }, [enabled]);
  return status;
}

export function useCollaborationRuns(
  limit = 20,
  agentId?: string,
  options?: QueryOpts<ListResponse<CollaborationSummaryView>>
) {
  const qc = useQueryClient();
  const titles = useRef(new Map<string, string>());
  const query = useQuery<ListResponse<CollaborationSummaryView>, ApiError>({
    queryKey: queryKeys.collaborationRuns.list(limit, agentId),
    queryFn: async () => {
      const titlesAtStart = new Map(titles.current);
      const list = await collaborationRunsApi.list(limit, agentId);
      return {
        ...list,
        data: list.data.map((item) => {
          const title = titles.current.get(item.collaborationId);
          if (title && title !== titlesAtStart.get(item.collaborationId)) return { ...item, title };
          titles.current.delete(item.collaborationId);
          return item;
        })
      };
    },
    ...options,
    // A member can start a new turn in a previously completed collaboration.
    // Refresh the visible home list without opening a socket for every row.
    refetchInterval: 15_000
  });
  // Only newly created collaborations can have automatic naming in flight.
  // Keep a short subscription beyond the 30-second naming deadline, including
  // after navigation, without replaying full histories for every sidebar row.
  const visibleTitles = JSON.stringify(
    (query.data?.data ?? []).slice(0, 50).map((item) => [item.collaborationId, item.createdAt])
  );
  useEffect(() => {
    if (options?.enabled === false) return undefined;
    const stops: (() => void)[] = [];
    for (const [collaborationId, createdAt] of JSON.parse(visibleTitles) as [string, string][]) {
      const remaining = new Date(createdAt).getTime() + 90_000 - Date.now();
      if (!Number.isFinite(remaining) || remaining <= 0) continue;
      const controller = new AbortController();
      void subscribeCollaboration(collaborationId, controller.signal, {
        onRun: () => undefined,
        onTitle: (title) => {
          titles.current.set(collaborationId, title);
          applyCollaborationTitle(qc, collaborationId, title);
        }
      });
      const timer = setTimeout(() => controller.abort(), Math.min(remaining, 90_000));
      stops.push(() => {
        clearTimeout(timer);
        controller.abort();
      });
    }
    return () => stops.forEach((stop) => stop());
  }, [visibleTitles, options?.enabled, qc]);
  return query;
}

function applyCollaborationTitle(qc: QueryClient, collaborationId: string, title: string) {
  qc.setQueryData<CollaborationStateView>(
    queryKeys.collaborationRuns.detail(collaborationId),
    (state) => (state ? { ...state, title } : state)
  );
  qc.setQueriesData<ListResponse<CollaborationSummaryView>>(
    { queryKey: [...queryKeys.collaborationRuns.all, 'list'] },
    (list) =>
      list
        ? {
            ...list,
            data: list.data.map((item) =>
              item.collaborationId === collaborationId ? { ...item, title } : item
            )
          }
        : list
  );
}

const COLLABORATION_STATE_READ_TIMEOUT_MS = 15_000;

function collaborationStateReadSignal(parent: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent.aborted) abort();
  else parent.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, COLLABORATION_STATE_READ_TIMEOUT_MS);
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      parent.removeEventListener('abort', abort);
    }
  };
}

export function useCollaborationCollaborators(
  collaborationId: string | undefined,
  options?: QueryOpts<ListResponse<CollaboratorView>>
) {
  const query = useQuery<ListResponse<CollaboratorView>, ApiError>({
    queryKey: ['collaborations', collaborationId ?? 'unresolved', 'collaborators'],
    queryFn: () => collaborationsApi.collaborators(collaborationId ?? ''),
    ...options,
    refetchInterval: false,
    enabled: Boolean(collaborationId) && (options?.enabled ?? true)
  });
  const qc = useQueryClient();
  useEffect(() => {
    if (!collaborationId || !(options?.enabled ?? true)) return undefined;
    return subscribeCollaborationEvents(
      collaborationId,
      (event) => {
        if (
          [
            'collaborator.added',
            'collaborator.invited',
            'collaborator.joined',
            'collaborator.removed'
          ].includes(event.type)
        ) {
          void qc.invalidateQueries({
            queryKey: ['collaborations', collaborationId, 'collaborators']
          });
        }
      },
      () => {
        void qc.invalidateQueries({
          queryKey: ['collaborations', collaborationId, 'collaborators']
        });
      }
    );
  }, [collaborationId, options?.enabled, qc]);
  return query;
}

export function useMatters(
  params: MatterListParams | number = 50,
  options?: QueryOpts<MatterListResponse>
) {
  return useQuery<MatterListResponse, ApiError>({
    queryKey: queryKeys.matters.list(params),
    queryFn: () => mattersApi.list(params),
    ...options,
    refetchInterval: false
  });
}

export function useMatter(matterId: string | undefined, options?: QueryOpts<MatterView>) {
  return useQuery<MatterView, ApiError>({
    queryKey: queryKeys.matters.detail(matterId ?? 'unresolved'),
    queryFn: () => mattersApi.get(matterId ?? ''),
    ...options,
    refetchInterval: false,
    enabled: Boolean(matterId) && (options?.enabled ?? true)
  });
}

export function useMatterStats(options?: QueryOpts<MatterStatsView>) {
  return useQuery<MatterStatsView, ApiError>({
    queryKey: queryKeys.matters.stats(),
    queryFn: () => mattersApi.stats(),
    ...options,
    refetchInterval: false
  });
}

export function useMatterDocuments(
  matterId: string | undefined,
  options?: QueryOpts<MatterDocumentsResponse>
) {
  return useQuery<MatterDocumentsResponse, ApiError>({
    queryKey: queryKeys.matters.documents(matterId ?? 'unresolved'),
    queryFn: () => mattersApi.documents(matterId ?? ''),
    ...options,
    refetchInterval: false,
    enabled: Boolean(matterId) && (options?.enabled ?? true)
  });
}

export function useUpdateMatterWorkspace() {
  const qc = useQueryClient();
  return useMutation<MatterWorkspaceUpdateResponse, ApiError, UpdateMatterWorkspaceRequest>({
    mutationFn: (input) => mattersApi.updateWorkspace(input),
    onSuccess: (result, variables) => {
      qc.setQueryData<MatterView>(queryKeys.matters.detail(variables.matterId), (current) =>
        current
          ? { ...current, rowVersion: result.rowVersion, workspace: result.workspace }
          : current
      );
      void qc.invalidateQueries({ queryKey: queryKeys.matters.all });
      void qc.invalidateQueries({ queryKey: ['matters'] });
    }
  });
}

export function useMatterMemory(
  matterId: string | undefined,
  options?: QueryOpts<MatterMemoryView>
) {
  return useQuery<MatterMemoryView, ApiError>({
    queryKey: queryKeys.matters.memory(matterId ?? 'unresolved'),
    queryFn: () => mattersApi.memory(matterId ?? ''),
    ...options,
    enabled: Boolean(matterId) && (options?.enabled ?? true)
  });
}

export function useMatterEvents(
  matterId: string | undefined,
  after = 0,
  options?: QueryOpts<ListResponse<MatterEventView>>
) {
  return useQuery<ListResponse<MatterEventView>, ApiError>({
    queryKey: queryKeys.matters.events(matterId ?? 'unresolved', after),
    queryFn: () => mattersApi.events(matterId ?? '', after),
    ...options,
    enabled: Boolean(matterId) && (options?.enabled ?? true)
  });
}

export function useCaptureMatter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: mattersApi.capture,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
    }
  });
}

export function useUpdateMatterMemory() {
  const queryClient = useQueryClient();
  return useMutation<MatterMemoryView, ApiError, UpdateMatterMemoryRequest>({
    mutationFn: mattersApi.updateMemory,
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKeys.matters.memory(saved.matterId), saved);
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
    }
  });
}

export function useCompleteMatter() {
  const queryClient = useQueryClient();
  return useMutation<MatterView, ApiError, CompleteMatterRequest>({
    mutationFn: mattersApi.complete,
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKeys.matters.detail(saved.matterId), saved);
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
    }
  });
}

export function useAddMatterMember() {
  const queryClient = useQueryClient();
  return useMutation<MatterMemberView, ApiError, Parameters<typeof mattersApi.addMember>[0]>({
    mutationFn: mattersApi.addMember,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
    }
  });
}

export function useRemoveMatterMember() {
  const queryClient = useQueryClient();
  return useMutation<MatterMemberView, ApiError, Parameters<typeof mattersApi.removeMember>[0]>({
    mutationFn: mattersApi.removeMember,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
    }
  });
}

export function useMatterMembers(
  matterId: string | undefined,
  options?: QueryOpts<ListResponse<MatterMemberView>>
) {
  return useQuery<ListResponse<MatterMemberView>, ApiError>({
    queryKey: queryKeys.matters.members(matterId ?? 'unresolved'),
    queryFn: () => mattersApi.members(matterId ?? ''),
    ...options,
    refetchInterval: false,
    enabled: Boolean(matterId) && (options?.enabled ?? true)
  });
}

export function useMatterGoalBindings(
  matterId: string | undefined,
  options?: QueryOpts<ListResponse<MatterGoalBindingView>>
) {
  return useQuery<ListResponse<MatterGoalBindingView>, ApiError>({
    queryKey: queryKeys.matters.goalBindings(matterId ?? 'unresolved'),
    queryFn: () => mattersApi.goalBindings(matterId ?? ''),
    ...options,
    refetchInterval: false,
    enabled: Boolean(matterId) && (options?.enabled ?? true)
  });
}

export function useCollaborationMatterContext(
  collaborationId: string | undefined,
  options?: QueryOpts<CollaborationMatterContextView>
) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!collaborationId || options?.enabled === false) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        void qc.invalidateQueries({ queryKey: queryKeys.matters.all });
      }, 150);
    };
    const unsubscribe = subscribeCollaborationEvents(
      collaborationId,
      (event) => {
        if (
          [
            'collaboration.matter.bound',
            'collaboration.matter.unbound',
            'collaboration.matters.changed'
          ].includes(event.type)
        )
          refresh();
      },
      refresh
    );
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [collaborationId, options?.enabled, qc]);
  return useQuery<CollaborationMatterContextView, ApiError>({
    queryKey: queryKeys.matters.collaborationContext(collaborationId ?? 'unresolved'),
    queryFn: () => mattersApi.collaborationContext(collaborationId ?? ''),
    ...options,
    refetchInterval: false,
    enabled: Boolean(collaborationId) && (options?.enabled ?? true)
  });
}

/** Current, sourced message-to-matter relations of one collaboration. */
export function useCollaborationMessageAssignments(
  collaborationId: string | undefined,
  options?: QueryOpts<ListResponse<MatterMessageAssignmentView>>
) {
  return useQuery<ListResponse<MatterMessageAssignmentView>, ApiError>({
    queryKey: ['matters', 'message-assignments', collaborationId ?? 'unresolved'],
    queryFn: () => mattersApi.messageAssignments(collaborationId ?? ''),
    ...options,
    refetchInterval: false,
    enabled: Boolean(collaborationId) && (options?.enabled ?? true)
  });
}

/** What changed since this user's own reading watermark. */
export function useMatterReentry(
  matterId: string | undefined,
  options?: QueryOpts<{
    sections: MatterReentrySectionView[];
    cursor: MatterReentryCursorView;
  }>
) {
  return useQuery<
    {
      sections: MatterReentrySectionView[];
      cursor: MatterReentryCursorView;
    },
    ApiError
  >({
    queryKey: ['matters', 'reentry', matterId ?? 'unresolved'],
    queryFn: () => mattersApi.reentry(matterId ?? ''),
    ...options,
    refetchInterval: false,
    enabled: Boolean(matterId) && (options?.enabled ?? true)
  });
}

/** Advances the caller's watermark after an actual read. */
export function useMarkMatterViewed(
  options?: UseMutationOptions<
    MatterReentryCursorView,
    ApiError,
    { matterId: string; throughEventSequence: number }
  >
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { matterId: string; throughEventSequence: number }) =>
      mattersApi.markReentryViewed(input.matterId, input.throughEventSequence),
    ...options,
    onSuccess: (data, input, context, mutation) => {
      void queryClient.invalidateQueries({
        queryKey: ['matters', 'reentry', input.matterId]
      });
      void options?.onSuccess?.(data, input, context, mutation);
    }
  });
}

/** Bounded impact projection for one changed matter. */
export function useMatterImpact(
  matterId: string | undefined,
  affectedKeys: string[] = [],
  options?: QueryOpts<ListResponse<MatterImpactView>>
) {
  return useQuery<ListResponse<MatterImpactView>, ApiError>({
    queryKey: ['matters', 'impact', matterId ?? 'unresolved', affectedKeys],
    queryFn: () => mattersApi.impact(matterId ?? '', affectedKeys),
    ...options,
    refetchInterval: false,
    enabled: Boolean(matterId) && affectedKeys.length > 0 && (options?.enabled ?? true)
  });
}

/** Records one typed edge between two accessible matters. */
export function useRelateMatters(
  options?: UseMutationOptions<
    MatterRelationView,
    ApiError,
    Parameters<typeof mattersApi.relate>[0]
  >
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof mattersApi.relate>[0]) => mattersApi.relate(input),
    ...options,
    onSuccess: (data, input, context, mutation) => {
      void queryClient.invalidateQueries({ queryKey: ['matters', 'impact'] });
      void options?.onSuccess?.(data, input, context, mutation);
    }
  });
}

/** A matter's structured fact state; effectiveOnly omits proposals and history. */
export function useMatterFacts(
  matterId: string | undefined,
  effectiveOnly = false,
  options?: QueryOpts<ListResponse<MatterFactView>>
) {
  return useQuery<ListResponse<MatterFactView>, ApiError>({
    queryKey: ['matters', 'facts', matterId ?? 'unresolved', effectiveOnly],
    queryFn: () => mattersApi.facts(matterId ?? '', effectiveOnly),
    ...options,
    refetchInterval: false,
    enabled: Boolean(matterId) && (options?.enabled ?? true)
  });
}

/** Records one sourced proposal or confirmed fact decision. */
export function useRecordMatterFact(
  options?: UseMutationOptions<
    ListResponse<MatterFactView>,
    ApiError,
    Parameters<typeof mattersApi.recordFact>[0]
  >
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof mattersApi.recordFact>[0]) =>
      mattersApi.recordFact(input),
    ...options,
    onSuccess: async (data, input, context, mutation) => {
      // Facts/re-entry and the workspace use separate existing key families.
      // Refresh both so confirmation cannot leave an old pending summary or
      // a stale version fence beside the updated decision.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['matters'] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.matters.all })
      ]);
      await options?.onSuccess?.(data, input, context, mutation);
    }
  });
}

/** Records one explicit, correctable attribution decision. */
export function useAssignMatterMessages(
  options?: UseMutationOptions<
    ListResponse<MatterMessageAssignmentView>,
    ApiError,
    { collaborationId: string; messageIds: string[]; matterId: string }
  >
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { collaborationId: string; messageIds: string[]; matterId: string }) =>
      mattersApi.assignMessages(input),
    ...options,
    onSuccess: (data, input, context, mutation) => {
      void queryClient.invalidateQueries({
        queryKey: ['matters', 'message-assignments', input.collaborationId]
      });
      void options?.onSuccess?.(data, input, context, mutation);
    }
  });
}

export function useCreateMatter(
  options?: UseMutationOptions<MatterView, ApiError, CreateMatterRequest>
) {
  const queryClient = useQueryClient();
  return useMutation<MatterView, ApiError, CreateMatterRequest>({
    ...options,
    mutationFn: (input) => mattersApi.create(input),
    onSuccess: (...args) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useUpdateMatter(
  options?: UseMutationOptions<MatterView, ApiError, UpdateMatterRequest>
) {
  const queryClient = useQueryClient();
  return useMutation<MatterView, ApiError, UpdateMatterRequest>({
    ...options,
    mutationFn: (input) => mattersApi.update(input),
    onSuccess: (...args) => {
      const updated = args[0];
      queryClient.setQueryData(queryKeys.matters.detail(updated.matterId), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useBindCollaborationMatter(
  options?: UseMutationOptions<
    CollaborationMatterBindingView,
    ApiError,
    { collaborationId: string; matterId: string }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    CollaborationMatterBindingView,
    ApiError,
    { collaborationId: string; matterId: string }
  >({
    ...options,
    mutationFn: (input) => mattersApi.bindCollaboration(input),
    onSuccess: (...args) => {
      const variables = args[1];
      void queryClient.invalidateQueries({
        queryKey: queryKeys.matters.collaborationContext(variables.collaborationId)
      });
      options?.onSuccess?.(...args);
    }
  });
}

export function useOpenMatterCollaboration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (matterId: string) => mattersApi.openCollaboration(matterId),
    onSuccess: () => {
      // Reload the summary so its owner display name survives the entry's
      // smaller Matter contract. This prefix includes collaboration context.
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
      void queryClient.invalidateQueries({
        queryKey: [...queryKeys.collaborationRuns.all, 'list']
      });
    }
  });
}

export function useUnbindCollaborationMatter(
  options?: UseMutationOptions<
    CollaborationMatterBindingView,
    ApiError,
    { collaborationId: string; matterId: string }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    CollaborationMatterBindingView,
    ApiError,
    { collaborationId: string; matterId: string }
  >({
    ...options,
    mutationFn: (input) => mattersApi.unbindCollaboration(input),
    onSuccess: (...args) => {
      const variables = args[1];
      void queryClient.invalidateQueries({
        queryKey: queryKeys.matters.collaborationContext(variables.collaborationId)
      });
      options?.onSuccess?.(...args);
    }
  });
}

export function useBindMatterGoal(
  options?: UseMutationOptions<MatterGoalBindingView, ApiError, BindMatterGoalRequest>
) {
  const queryClient = useQueryClient();
  return useMutation<MatterGoalBindingView, ApiError, BindMatterGoalRequest>({
    ...options,
    mutationFn: (input) => mattersApi.bindGoal(input),
    onSuccess: (...args) => {
      const variables = args[1];
      void queryClient.invalidateQueries({
        queryKey: queryKeys.matters.goalBindings(variables.matterId)
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useReviseMatterGoalBinding(
  options?: UseMutationOptions<MatterGoalBindingView, ApiError, ReviseMatterGoalBindingRequest>
) {
  const queryClient = useQueryClient();
  return useMutation<MatterGoalBindingView, ApiError, ReviseMatterGoalBindingRequest>({
    ...options,
    mutationFn: (input) => mattersApi.reviseGoalBinding(input),
    onSuccess: (...args) => {
      const variables = args[1];
      void queryClient.invalidateQueries({
        queryKey: queryKeys.matters.goalBindings(variables.matterId)
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useCancelMatterGoalBinding(
  options?: UseMutationOptions<MatterGoalBindingView, ApiError, CancelMatterGoalBindingRequest>
) {
  const queryClient = useQueryClient();
  return useMutation<MatterGoalBindingView, ApiError, CancelMatterGoalBindingRequest>({
    ...options,
    mutationFn: (input) => mattersApi.cancelGoalBinding(input),
    onSuccess: (...args) => {
      const variables = args[1];
      void queryClient.invalidateQueries({
        queryKey: queryKeys.matters.goalBindings(variables.matterId)
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.matters.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useCollaborationState(
  collaborationId: string | undefined,
  options?: QueryOpts<CollaborationStateView>
) {
  const qc = useQueryClient();
  const titles = useRef(new Map<string, string>());
  const enabled = Boolean(collaborationId) && (options?.enabled ?? true);
  const query = useQuery<CollaborationStateView, ApiError>({
    queryKey: queryKeys.collaborationRuns.detail(collaborationId ?? 'unresolved'),
    queryFn: async ({ signal }) => {
      const request = collaborationStateReadSignal(signal);
      try {
        const titleAtStart = titles.current.get(collaborationId ?? '');
        const state = await collaborationRunsApi.state(collaborationId ?? '', undefined, {
          signal: request.signal
        });
        // An initial REST response may have started before the title event.
        const title = titles.current.get(state.collaborationId);
        const incoming = title && title !== titleAtStart ? { ...state, title } : state;
        titles.current.delete(state.collaborationId);
        return mergeCollaborationStateHistory(
          qc.getQueryData<CollaborationStateView>(
            queryKeys.collaborationRuns.detail(state.collaborationId)
          ),
          incoming
        );
      } finally {
        request.dispose();
      }
    },
    ...options,
    // An already-terminal run may never emit another socket event. Recover a
    // failed initial history read without requiring navigation or a new task.
    refetchInterval: (current) =>
      current.state.error && retryableCollaborationRead(current.state.error) ? 5_000 : false,
    enabled
  });
  const earlierRuns = useMutation({
    mutationFn: (input: { collaborationId: string; createdAt: string; runId: string }) =>
      collaborationRunsApi.state(input.collaborationId, input),
    onSuccess: (page, input) => {
      const key = queryKeys.collaborationRuns.detail(input.collaborationId);
      qc.setQueryData<CollaborationStateView>(key, (current) => {
        // Ignore a response whose cursor was already consumed or reset.
        if (
          !current ||
          current.nextRunCursor?.runId !== input.runId ||
          current.nextRunCursor.createdAt !== input.createdAt
        )
          return current;
        return mergeCollaborationStateHistory(current, page, true);
      });
    }
  });
  useEffect(() => {
    if (!collaborationId || !enabled) return undefined;
    const controller = new AbortController();
    let refreshing = false;
    let historyDirty = false;
    let listDirty = false;
    const listedRuns = new Set<string>();
    const refresh = async (history: boolean, list: boolean) => {
      historyDirty ||= history;
      listDirty ||= list;
      if (refreshing) return;
      refreshing = true;
      try {
        while (!controller.signal.aborted && (historyDirty || listDirty)) {
          const readHistory = historyDirty;
          const readList = listDirty;
          historyDirty = false;
          listDirty = false;
          // Join an in-flight read instead of cancelling/restarting it for
          // every streamed update. Events during that read get one trailing
          // refresh, including a final event absent from the old response.
          await Promise.all([
            readHistory &&
              qc.invalidateQueries(
                {
                  queryKey: queryKeys.collaborationRuns.detail(collaborationId)
                },
                { cancelRefetch: false }
              ),
            readList &&
              qc.invalidateQueries(
                {
                  queryKey: [...queryKeys.collaborationRuns.all, 'list']
                },
                { cancelRefetch: false }
              )
          ]);
        }
      } finally {
        refreshing = false;
      }
    };
    void subscribeCollaboration(collaborationId, controller.signal, {
      onRun: (run) => {
        const key = queryKeys.collaborationRuns.detail(collaborationId);
        const state = qc.getQueryData<CollaborationStateView>(key);
        const known = state?.runs.some((item) => item.runId === run.runId);
        if (known) {
          qc.setQueryData<CollaborationStateView>(key, (current) =>
            current
              ? {
                  ...current,
                  updatedAt: run.updatedAt > current.updatedAt ? run.updatedAt : current.updatedAt,
                  runs: current.runs.map((item) =>
                    item.runId === run.runId && run.updatedAt >= item.updatedAt
                      ? { ...run, message: run.message ?? item.message }
                      : item
                  )
                }
              : current
          );
        }
        const milestone = `${run.runId}:${run.presentation.lifecycle === 'terminal' ? 'terminal' : 'seen'}`;
        const refreshList =
          (!known || run.presentation.lifecycle === 'terminal') && !listedRuns.has(milestone);
        if (refreshList) listedRuns.add(milestone);
        if (!known || refreshList) void refresh(!known, refreshList);
      },
      onTitle: (title) => {
        titles.current.set(collaborationId, title);
        applyCollaborationTitle(qc, collaborationId, title);
      }
    });
    return () => controller.abort();
  }, [collaborationId, enabled, qc]);
  useEffect(() => {
    if (!collaborationId || !enabled) return;
    return subscribeCollaborationEvents(
      collaborationId,
      (event) => {
        if (event.type !== 'collaboration.renamed' || typeof event.payload.name !== 'string')
          return;
        titles.current.set(collaborationId, event.payload.name);
        applyCollaborationTitle(qc, collaborationId, event.payload.name);
      },
      () => {
        titles.current.delete(collaborationId);
        void qc.invalidateQueries({
          queryKey: queryKeys.collaborationRuns.detail(collaborationId)
        });
        void qc.invalidateQueries({ queryKey: [...queryKeys.collaborationRuns.all, 'list'] });
      }
    );
  }, [collaborationId, enabled, qc]);
  return {
    ...query,
    isLoadingEarlierRuns:
      earlierRuns.isPending && earlierRuns.variables?.collaborationId === collaborationId,
    earlierRunsError:
      earlierRuns.variables?.collaborationId === collaborationId ? earlierRuns.error : null,
    loadEarlierRuns: () => {
      if (!collaborationId || !enabled || earlierRuns.isPending) return;
      const state = qc.getQueryData<CollaborationStateView>(
        queryKeys.collaborationRuns.detail(collaborationId)
      );
      if (state?.hasMoreRuns && state.nextRunCursor) {
        earlierRuns.mutate({ collaborationId, ...state.nextRunCursor });
      }
    }
  };
}

export function useCollaborationUsage(
  collaborationId: string | undefined,
  options?: QueryOpts<CollaborationUsageView>
) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!collaborationId || options?.enabled === false) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    void subscribeCollaboration(collaborationId, controller.signal, {
      onRun: () => {
        if (timer !== undefined) return;
        timer = setTimeout(() => {
          timer = undefined;
          void qc.invalidateQueries({
            queryKey: queryKeys.collaborationRuns.usage(collaborationId)
          });
        }, 1000);
      }
    }).catch(() => undefined);
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [collaborationId, options?.enabled, qc]);
  return useQuery<CollaborationUsageView, ApiError>({
    queryKey: queryKeys.collaborationRuns.usage(collaborationId ?? 'unresolved'),
    queryFn: () => collaborationRunsApi.usage(collaborationId ?? ''),
    ...options,
    refetchInterval: false,
    enabled: Boolean(collaborationId) && (options?.enabled ?? true)
  });
}

export function useCollaborationMemory(
  collaborationId: string | undefined,
  options?: QueryOpts<CollaborationMemoryView>
) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!collaborationId || options?.enabled === false) return;
    const refresh = () => {
      void qc.invalidateQueries({ queryKey: ['collaborations', collaborationId, 'memory'] });
    };
    return subscribeCollaborationEvents(
      collaborationId,
      (event) => {
        if (event.type === 'collaboration.memory.updated') refresh();
      },
      refresh
    );
  }, [collaborationId, options?.enabled, qc]);
  return useQuery<CollaborationMemoryView, ApiError>({
    queryKey: ['collaborations', collaborationId ?? 'unresolved', 'memory'],
    queryFn: () => collaborationsApi.memory(collaborationId ?? ''),
    ...options,
    refetchInterval: false,
    enabled: Boolean(collaborationId) && (options?.enabled ?? true)
  });
}

export function useUpdateCollaborationMemory(
  options?: UseMutationOptions<
    CollaborationMemoryDocumentView,
    ApiError,
    UpdateCollaborationMemoryRequest
  >
) {
  const queryClient = useQueryClient();
  return useMutation<CollaborationMemoryDocumentView, ApiError, UpdateCollaborationMemoryRequest>({
    mutationFn: (body) => collaborationsApi.updateMemory(body),
    onSuccess: (document, variables, ...rest) => {
      void queryClient.invalidateQueries({
        queryKey: ['collaborations', variables.collaborationId, 'memory']
      });
      options?.onSuccess?.(document, variables, ...rest);
    },
    ...options
  });
}

export function useAgentAttachment(
  attachmentId: string | undefined,
  options?: QueryOpts<AgentAttachmentView>
) {
  return useQuery<AgentAttachmentView, ApiError>({
    queryKey: queryKeys.agentAttachments.detail(attachmentId ?? 'unresolved'),
    queryFn: () => getAgentAttachment(attachmentId ?? ''),
    ...options,
    enabled: Boolean(attachmentId) && (options?.enabled ?? true)
  });
}

export function useUploadAgentAttachment(
  options?: UseMutationOptions<AgentAttachmentView, ApiError, File>
) {
  return useMutation<AgentAttachmentView, ApiError, File>({
    ...options,
    mutationFn: uploadAgentAttachment
  });
}

export function useStartCollaborationRun(
  options?: UseMutationOptions<CollaborationRunView, ApiError, StartCollaborationRunRequest>,
  stream?: {
    onRun?: (run: CollaborationRunView) => void;
    onProgress?: (progress: CollaborationRunPlanningProgress) => void;
    onLifecycle?: (event: CollaborationRunLifecycleEvent) => void;
  }
) {
  const qc = useQueryClient();
  const admissionController = useRef<AbortController | undefined>(undefined);
  const mutation = useMutation<CollaborationRunView, ApiError, StartCollaborationRunRequest>({
    ...options,
    mutationFn: async (body) => {
      const controller = new AbortController();
      admissionController.current = controller;
      try {
        return await startCollaborationRun(
          body,
          {
            onRun: (run) => {
              qc.setQueryData(queryKeys.collaborationRuns.run(run.collaborationId, run.runId), run);
              stream?.onRun?.(run);
            },
            onProgress: stream?.onProgress,
            onLifecycle: stream?.onLifecycle
          },
          { signal: controller.signal }
        );
      } finally {
        if (admissionController.current === controller) admissionController.current = undefined;
      }
    },
    onSuccess: (...args) => {
      const run = args[0];
      qc.setQueryData(queryKeys.collaborationRuns.run(run.collaborationId, run.runId), run);
      qc.invalidateQueries({ queryKey: queryKeys.collaborationRuns.all });
      options?.onSuccess?.(...args);
    }
  });
  return Object.assign(mutation, { cancelAdmission: () => admissionController.current?.abort() });
}

export function useSendCollaborationMessage(
  options?: UseMutationOptions<
    CollaborationMessageResult,
    ApiError,
    SendCollaborationMessageRequest
  >,
  stream?: {
    onRun?: (run: CollaborationRunView) => void;
    onProgress?: (progress: CollaborationRunPlanningProgress) => void;
    onLifecycle?: (event: CollaborationRunLifecycleEvent) => void;
  }
) {
  const qc = useQueryClient();
  const admissionController = useRef<AbortController | undefined>(undefined);
  const mutation = useMutation<
    CollaborationMessageResult,
    ApiError,
    SendCollaborationMessageRequest
  >({
    ...options,
    mutationFn: async (body) => {
      const controller = new AbortController();
      admissionController.current = controller;
      try {
        return await sendCollaborationMessage(
          body,
          {
            onRun: (run) => {
              qc.setQueryData(queryKeys.collaborationRuns.run(run.collaborationId, run.runId), run);
              stream?.onRun?.(run);
            },
            onProgress: stream?.onProgress,
            onLifecycle: stream?.onLifecycle
          },
          { signal: controller.signal }
        );
      } finally {
        if (admissionController.current === controller) admissionController.current = undefined;
      }
    },
    onSuccess: (...args) => {
      const run = args[0];
      if (!('inputId' in run))
        qc.setQueryData(queryKeys.collaborationRuns.run(run.collaborationId, run.runId), run);
      qc.invalidateQueries({ queryKey: queryKeys.collaborationRuns.all });
      options?.onSuccess?.(...args);
    }
  });
  return Object.assign(mutation, { cancelAdmission: () => admissionController.current?.abort() });
}

export function useAppendCollaborationInput(
  options?: UseMutationOptions<CollaborationInputReceipt, ApiError, AppendCollaborationInputRequest>
) {
  const qc = useQueryClient();
  return useMutation<CollaborationInputReceipt, ApiError, AppendCollaborationInputRequest>({
    ...options,
    mutationFn: appendCollaborationInput,
    onSuccess: (...args) => {
      const receipt = args[0];
      void qc.invalidateQueries({
        queryKey: queryKeys.collaborationRuns.detail(receipt.collaborationId)
      });
      void qc.invalidateQueries({ queryKey: queryKeys.collaborationRuns.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useCompactCollaborationContext(
  options?: UseMutationOptions<CollaborationContextCompactionResult, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<CollaborationContextCompactionResult, ApiError, string>({
    ...options,
    mutationFn: compactCollaborationContext,
    onSuccess: (...args) => {
      const result = args[0];
      void qc.invalidateQueries({
        queryKey: ['collaborations', result.collaborationId, 'memory']
      });
      options?.onSuccess?.(...args);
    }
  });
}

export function useCancelCollaborationRun(
  options?: UseMutationOptions<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string }
  >
) {
  const qc = useQueryClient();
  return useMutation<CollaborationRunView, ApiError, { collaborationId: string; runId: string }>({
    ...options,
    mutationFn: ({ collaborationId, runId }) => cancelCollaborationRun(collaborationId, runId),
    onSuccess: (...args) => {
      const run = args[0];
      qc.setQueryData(queryKeys.collaborationRuns.run(run.collaborationId, run.runId), run);
      options?.onSuccess?.(...args);
    }
  });
}

function useCollaborationRunControl(
  control: (collaborationId: string, runId: string) => Promise<CollaborationRunView>,
  options?: UseMutationOptions<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string }
  >
) {
  const qc = useQueryClient();
  return useMutation<CollaborationRunView, ApiError, { collaborationId: string; runId: string }>({
    ...options,
    mutationFn: ({ collaborationId, runId }) => control(collaborationId, runId),
    onSuccess: (...args) => {
      const run = args[0];
      qc.setQueryData(queryKeys.collaborationRuns.run(run.collaborationId, run.runId), run);
      qc.invalidateQueries({ queryKey: queryKeys.collaborationRuns.detail(run.collaborationId) });
      options?.onSuccess?.(...args);
    }
  });
}

export function useInterruptCollaborationRun(
  options?: UseMutationOptions<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string }
  >
) {
  return useCollaborationRunControl(interruptCollaborationRun, options);
}

export function usePauseCollaborationRun(
  options?: UseMutationOptions<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string }
  >
) {
  return useCollaborationRunControl(pauseCollaborationRun, options);
}

export function useContinueCollaborationRun(
  options?: UseMutationOptions<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string }
  >
) {
  return useCollaborationRunControl(continueCollaborationRun, options);
}

export function useResumeCollaborationRun(
  options?: UseMutationOptions<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string }
  >
) {
  return useCollaborationRunControl(resumeCollaborationRun, options);
}

export function useRetryCollaborationRun(
  options?: UseMutationOptions<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string }
  >
) {
  return useCollaborationRunControl(retryCollaborationRun, options);
}

export function useDecideCollaborationRunApproval(
  options?: UseMutationOptions<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string; body: DecideCollaborationRunApprovalRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string; body: DecideCollaborationRunApprovalRequest }
  >({
    ...options,
    mutationFn: ({ collaborationId, runId, body }) =>
      decideCollaborationRunApproval(collaborationId, runId, body),
    onSuccess: (...args) => {
      const run = args[0];
      qc.setQueryData(queryKeys.collaborationRuns.run(run.collaborationId, run.runId), run);
      qc.invalidateQueries({ queryKey: queryKeys.collaborationRuns.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useProvideCollaborationRunInput(
  options?: UseMutationOptions<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string; body: ProvideCollaborationRunInputRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    CollaborationRunView,
    ApiError,
    { collaborationId: string; runId: string; body: ProvideCollaborationRunInputRequest }
  >({
    ...options,
    mutationFn: ({ collaborationId, runId, body }) =>
      provideCollaborationRunInput(collaborationId, runId, body),
    onSuccess: (...args) => {
      const run = args[0];
      qc.setQueryData(queryKeys.collaborationRuns.run(run.collaborationId, run.runId), run);
      qc.invalidateQueries({ queryKey: queryKeys.collaborationRuns.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useTriggerAgentExecution(
  options?: UseMutationOptions<AgentExecutionView, ApiError, TriggerAgentExecutionRequest>
) {
  const qc = useQueryClient();
  return useMutation<AgentExecutionView, ApiError, TriggerAgentExecutionRequest>({
    ...options,
    mutationFn: (body) => agentExecutionsApi.trigger(body),
    onSuccess: (...args) => {
      qc.setQueryData(queryKeys.agentExecutions.detail(args[0].id), args[0]);
      qc.invalidateQueries({ queryKey: queryKeys.agentExecutions.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useAgentExecutionResult(
  executionId: string | undefined,
  options?: QueryOpts<AgentExecutionResultView>
) {
  return useQuery<AgentExecutionResultView, ApiError>({
    queryKey: queryKeys.agentExecutions.result(executionId ?? 'unresolved'),
    queryFn: () => agentExecutionsApi.getResult(executionId ?? ''),
    ...options,
    enabled: Boolean(executionId) && (options?.enabled ?? true)
  });
}

export function useAgentExecutionObservation(
  executionId: string | undefined,
  options?: QueryOpts<AgentExecutionObservationView>
) {
  return useQuery<AgentExecutionObservationView, ApiError>({
    queryKey: queryKeys.agentExecutions.observation(executionId ?? 'unresolved'),
    queryFn: () => agentExecutionsApi.getObservation(executionId ?? ''),
    refetchInterval: 1_000,
    ...options,
    enabled: Boolean(executionId) && (options?.enabled ?? true)
  });
}

export function useCancelAgentExecution(
  options?: UseMutationOptions<
    AgentExecutionView,
    ApiError,
    { executionId: string; expectedVersion: number }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    AgentExecutionView,
    ApiError,
    { executionId: string; expectedVersion: number }
  >({
    ...options,
    mutationFn: ({ executionId, expectedVersion }) =>
      agentExecutionsApi.cancel(executionId, expectedVersion),
    onSuccess: (...args) => {
      qc.setQueryData(queryKeys.agentExecutions.detail(args[0].id), args[0]);
      qc.invalidateQueries({
        queryKey: queryKeys.agentExecutions.observation(args[0].id)
      });
      options?.onSuccess?.(...args);
    }
  });
}

export function useSignalRuntimeExecution(
  options?: UseMutationOptions<
    WorkflowWaitSubscriptionView,
    ApiError,
    { executionId: string; body: SignalWorkflowExecutionRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    WorkflowWaitSubscriptionView,
    ApiError,
    { executionId: string; body: SignalWorkflowExecutionRequest }
  >({
    ...options,
    mutationFn: ({ executionId, body }) => runtimeExecutionsApi.signal(executionId, body),
    onSuccess: (...args) => {
      const wait = args[0];
      const observationKey = queryKeys.runtimeExecutions.observation(wait.executionId);
      qc.setQueryData<WorkflowExecutionObservationView>(observationKey, (current) =>
        current
          ? {
              ...current,
              waits: current.waits.map((item) => (item.id === wait.id ? wait : item))
            }
          : current
      );
      qc.invalidateQueries({ queryKey: observationKey });
      qc.invalidateQueries({
        queryKey: queryKeys.runtimeExecutions.detail(wait.executionId)
      });
      qc.invalidateQueries({ queryKey: queryKeys.runtimeExecutions.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useAnswerRuntimeWorkflowQuestion(
  options?: UseMutationOptions<
    WorkflowWaitSubscriptionView,
    ApiError,
    { executionId: string; body: AnswerWorkflowQuestionRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    WorkflowWaitSubscriptionView,
    ApiError,
    { executionId: string; body: AnswerWorkflowQuestionRequest }
  >({
    ...options,
    mutationFn: ({ executionId, body }) => runtimeExecutionsApi.answerQuestion(executionId, body),
    onSuccess: (...args) => {
      const wait = args[0];
      const observationKey = queryKeys.runtimeExecutions.observation(wait.executionId);
      qc.setQueryData<WorkflowExecutionObservationView>(observationKey, (current) =>
        current
          ? {
              ...current,
              waits: current.waits.map((item) => (item.id === wait.id ? wait : item))
            }
          : current
      );
      qc.invalidateQueries({ queryKey: observationKey });
      qc.invalidateQueries({
        queryKey: queryKeys.runtimeExecutions.detail(wait.executionId)
      });
      qc.invalidateQueries({ queryKey: queryKeys.runtimeExecutions.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useDecideRuntimeHumanTask(
  options?: UseMutationOptions<
    WorkflowHumanTaskView,
    ApiError,
    { humanTaskId: string; body: DecideWorkflowHumanTaskRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    WorkflowHumanTaskView,
    ApiError,
    { humanTaskId: string; body: DecideWorkflowHumanTaskRequest }
  >({
    ...options,
    mutationFn: ({ humanTaskId, body }) => runtimeExecutionsApi.decideHumanTask(humanTaskId, body),
    onSuccess: (...args) => {
      const humanTask = args[0];
      const observationKey = queryKeys.runtimeExecutions.observation(humanTask.executionId);
      qc.setQueryData<WorkflowExecutionObservationView>(observationKey, (current) =>
        current
          ? {
              ...current,
              humanTasks: current.humanTasks.map((item) =>
                item.id === humanTask.id ? humanTask : item
              )
            }
          : current
      );
      qc.invalidateQueries({ queryKey: observationKey });
      qc.invalidateQueries({
        queryKey: queryKeys.runtimeExecutions.detail(humanTask.executionId)
      });
      qc.invalidateQueries({ queryKey: queryKeys.runtimeExecutions.all });
      options?.onSuccess?.(...args);
    }
  });
}

export function useSetAgentFavorite(
  options?: UseMutationOptions<
    SetAgentFavoriteResult,
    ApiError,
    { id: string; body: SetAgentFavoriteRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    SetAgentFavoriteResult,
    ApiError,
    { id: string; body: SetAgentFavoriteRequest }
  >({
    ...options,
    mutationFn: ({ id, body }) => agentCenterApi.setFavorite(id, body),
    onSuccess: (data, variables, context, mutationContext) => {
      qc.setQueriesData<AaasAgentView[]>({ queryKey: queryKeys.agentCenter.selfAll }, (current) => {
        if (!Array.isArray(current)) return current;
        return current.map((agent) =>
          agent.id === data.id || agent.tenantAgentId === data.id
            ? {
                ...agent,
                favorite: data.favorite,
                usageCount: data.usageCount ?? agent.usageCount
              }
            : agent
        );
      });
      options?.onSuccess?.(data, variables, context, mutationContext);
    },
    onSettled: async (...args) => {
      await qc.invalidateQueries({ queryKey: queryKeys.agentCenter.selfAll });
      await options?.onSettled?.(...args);
    }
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

export function useTenantSkills(options?: QueryOpts<TenantSkillView[]>) {
  return useQuery<TenantSkillView[], ApiError>({
    queryKey: queryKeys.tenantSkills.skills,
    queryFn: async () => unwrap(await tenantSkillsApi.listSkills()),
    ...options
  });
}

export function useSelfSkills(options?: QueryOpts<TenantSkillView[]>) {
  return useQuery<TenantSkillView[], ApiError>({
    queryKey: queryKeys.selfSkills.skills,
    queryFn: async () => unwrap(await selfSkillsApi.listSkills()),
    ...options
  });
}

export function usePluginMarketOffers(
  filters: PluginCatalogFilters = {},
  options?: QueryOpts<PluginCatalogPage>
) {
  return useQuery<PluginCatalogPage, ApiError>({
    queryKey: queryKeys.pluginMarket.offers('active', filters, filters.cursor),
    queryFn: ({ signal }) => pluginMarketApi.listOffers(filters, signal),
    ...options
  });
}

export function usePluginMarketOffer(
  tenantId: string,
  reference: ExactOfferRef | undefined,
  options?: QueryOpts<PluginOfferDetail>
) {
  return useQuery<PluginOfferDetail, ApiError>({
    queryKey: queryKeys.pluginMarket.offer(
      tenantId,
      reference?.offerId ?? 'none',
      reference?.revisionId ?? 'none',
      reference?.digest ?? 'none'
    ),
    queryFn: ({ signal }) => pluginMarketApi.getOffer(reference!, signal),
    ...options,
    enabled:
      (options?.enabled ?? true) &&
      Boolean(tenantId && reference?.offerId && reference?.revisionId && reference?.digest)
  });
}

export function useInstalledPluginPackages(
  tenantId: string,
  options?: QueryOpts<InstalledPluginPackage[]>
) {
  return useQuery<InstalledPluginPackage[], ApiError>({
    queryKey: queryKeys.pluginMarket.packages(tenantId),
    queryFn: async ({ signal }) => unwrap(await pluginMarketApi.listPackages(100, signal)),
    ...options,
    enabled: (options?.enabled ?? true) && Boolean(tenantId)
  });
}

export function useInstallPluginPackage(
  tenantId: string,
  options?: UseMutationOptions<
    PluginLifecycleOperation,
    ApiError,
    { request: InstallPluginRequest; idempotencyKey: string }
  >
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ request, idempotencyKey }) =>
      pluginMarketApi.installPackage(request, idempotencyKey),
    ...options,
    onSuccess: (...args) => {
      void qc.invalidateQueries({ queryKey: queryKeys.pluginMarket.all(tenantId) });
      options?.onSuccess?.(...args);
    }
  });
}

export function useActivatePluginPackage(
  tenantId: string,
  options?: UseMutationOptions<
    PluginLifecycleOperation,
    ApiError,
    { request: ActivatePluginRequest; idempotencyKey: string }
  >
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ request, idempotencyKey }) =>
      pluginMarketApi.activatePackage(request, idempotencyKey),
    ...options,
    onSuccess: (...args) => {
      void qc.invalidateQueries({ queryKey: queryKeys.pluginMarket.all(tenantId) });
      options?.onSuccess?.(...args);
    }
  });
}

export function useRevokePluginActivation(
  tenantId: string,
  options?: UseMutationOptions<
    PluginActivationLeaseControl,
    ApiError,
    RevokePluginActivationRequest
  >
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (request) => pluginMarketApi.revokeActivation(request),
    ...options,
    onSuccess: (...args) => {
      void qc.invalidateQueries({ queryKey: queryKeys.pluginMarket.all(tenantId) });
      options?.onSuccess?.(...args);
    }
  });
}

function pluginConfigurationTargetReady(target: PluginConfigurationTarget) {
  return Boolean(
    target.pluginKey &&
    (target.scope === 'self'
      ? target.installationHandle || target.packageKey
      : target.tenantId && target.installationHandle)
  );
}

function invalidatePluginConfiguration(
  queryClient: QueryClient,
  target: PluginConfigurationTarget
) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.pluginMarket.configuration(target) });
  void queryClient.invalidateQueries({ queryKey: queryKeys.collaborationPluginCatalog.current });
  if (target.tenantId) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.pluginMarket.all(target.tenantId) });
  }
}

export function usePluginConfiguration(
  target: PluginConfigurationTarget,
  options?: QueryOpts<PluginConfigurationView>
) {
  return useQuery<PluginConfigurationView, ApiError>({
    queryKey: queryKeys.pluginMarket.configuration(target),
    queryFn: ({ signal }) => pluginConfigurationsApi.get(target, signal),
    ...options,
    enabled: (options?.enabled ?? true) && pluginConfigurationTargetReady(target)
  });
}

export function useValidatePluginConfiguration(
  target: PluginConfigurationTarget,
  options?: UseMutationOptions<
    PluginConfigurationValidation,
    ApiError,
    { values: Record<string, unknown>; idempotencyKey: string }
  >
) {
  return useMutation({
    mutationFn: ({ values, idempotencyKey }) =>
      pluginConfigurationsApi.validate(target, values, idempotencyKey),
    ...options,
    gcTime: 0
  });
}

export function useSavePluginConfiguration(
  target: PluginConfigurationTarget,
  options?: UseMutationOptions<PluginConfigurationView, ApiError, PluginConfigurationWrite>
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (write) => pluginConfigurationsApi.upsert(target, write),
    ...options,
    gcTime: 0,
    onSuccess: (...args) => {
      invalidatePluginConfiguration(queryClient, target);
      options?.onSuccess?.(...args);
    }
  });
}

type PluginConfigurationLifecycleMutation = {
  expectedControlVersion: number;
  idempotencyKey: string;
};

export function useDisablePluginConfiguration(
  target: PluginConfigurationTarget,
  options?: UseMutationOptions<
    PluginConfigurationView,
    ApiError,
    PluginConfigurationLifecycleMutation
  >
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ expectedControlVersion, idempotencyKey }) =>
      pluginConfigurationsApi.disable(target, expectedControlVersion, idempotencyKey),
    ...options,
    onSuccess: (...args) => {
      invalidatePluginConfiguration(queryClient, target);
      options?.onSuccess?.(...args);
    }
  });
}

export function useDeletePluginConfiguration(
  target: PluginConfigurationTarget,
  options?: UseMutationOptions<
    PluginConfigurationView,
    ApiError,
    PluginConfigurationLifecycleMutation
  >
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ expectedControlVersion, idempotencyKey }) =>
      pluginConfigurationsApi.delete(target, expectedControlVersion, idempotencyKey),
    ...options,
    onSuccess: (...args) => {
      invalidatePluginConfiguration(queryClient, target);
      options?.onSuccess?.(...args);
    }
  });
}

export function useSelfSkill(id: string | undefined, options?: QueryOpts<TenantSkillView>) {
  return useQuery<TenantSkillView, ApiError>({
    queryKey: queryKeys.selfSkills.skill(id ?? 'none'),
    queryFn: () => selfSkillsApi.getSkill(id ?? ''),
    ...options,
    enabled: (options?.enabled ?? true) && Boolean(id)
  });
}

export function useSelfSkillRevision(
  revisionId: string | undefined,
  options?: QueryOpts<TenantSkillRevisionView>
) {
  return useQuery<TenantSkillRevisionView, ApiError>({
    queryKey: queryKeys.selfSkills.skillRevisions(revisionId ?? 'none'),
    queryFn: () => selfSkillsApi.getSkillRevision(revisionId ?? ''),
    ...options,
    enabled: (options?.enabled ?? true) && Boolean(revisionId)
  });
}

export function useSelfSkillAsset(digest: string | undefined, options?: QueryOpts<string>) {
  return useQuery<string, ApiError>({
    queryKey: queryKeys.selfSkills.skillAsset(digest ?? 'none'),
    queryFn: () => selfSkillsApi.readSkillAsset(digest ?? ''),
    ...options,
    enabled: (options?.enabled ?? true) && Boolean(digest)
  });
}

export function useTenantSkillRevision(
  revisionId: string | undefined,
  options?: QueryOpts<TenantSkillRevisionView>
) {
  return useQuery<TenantSkillRevisionView, ApiError>({
    queryKey: queryKeys.tenantSkills.skillRevisions(revisionId ?? 'none'),
    queryFn: () => tenantSkillsApi.getSkillRevision(revisionId ?? ''),
    enabled: (options?.enabled ?? true) && Boolean(revisionId),
    ...options
  });
}

export function useCreateTenantSkill(
  options?: UseMutationOptions<TenantSkillView, ApiError, CreateTenantSkillRequest>
) {
  const qc = useQueryClient();
  return useMutation<TenantSkillView, ApiError, CreateTenantSkillRequest>({
    mutationFn: (body) => tenantSkillsApi.createSkill(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteTenantSkill(
  options?: UseMutationOptions<void, ApiError, { skillId: string }>
) {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { skillId: string }>({
    mutationFn: ({ skillId }) => tenantSkillsApi.deleteSkill(skillId),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      qc.invalidateQueries({ queryKey: queryKeys.selfSkills.skills });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useCreateTenantSkillRevision(
  options?: UseMutationOptions<
    TenantSkillRevisionView,
    ApiError,
    { skillId: string } & CreateTenantSkillRevisionRequest
  >
) {
  const qc = useQueryClient();
  return useMutation<
    TenantSkillRevisionView,
    ApiError,
    { skillId: string } & CreateTenantSkillRevisionRequest
  >({
    mutationFn: ({ skillId, manifest, sourceDigest, conversion }) =>
      tenantSkillsApi.createSkillRevision(skillId, { manifest, sourceDigest, conversion }),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useRevokeTenantSkillRevision(
  options?: UseMutationOptions<
    TenantSkillRevisionRevocationView,
    ApiError,
    { revisionId: string } & RevokeTenantSkillRevisionRequest
  >
) {
  const qc = useQueryClient();
  return useMutation<
    TenantSkillRevisionRevocationView,
    ApiError,
    { revisionId: string } & RevokeTenantSkillRevisionRequest
  >({
    mutationFn: ({ revisionId, reasonCode }) =>
      tenantSkillsApi.revokeSkillRevision(revisionId, { reasonCode }),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      qc.invalidateQueries({
        queryKey: queryKeys.tenantSkills.skillRevisions(args[1].revisionId)
      });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUploadTenantSkillAsset(
  options?: UseMutationOptions<
    SkillAssetMetadataView,
    ApiError,
    { content: string; mediaType: string }
  >
) {
  return useMutation<SkillAssetMetadataView, ApiError, { content: string; mediaType: string }>({
    mutationFn: ({ content, mediaType }) => tenantSkillsApi.uploadSkillAsset(content, mediaType),
    ...options
  });
}

export function useSearchSkillImports(
  options?: UseMutationOptions<SkillImportListingView[], ApiError, SearchSkillImportsRequest>
) {
  return useMutation<SkillImportListingView[], ApiError, SearchSkillImportsRequest>({
    mutationFn: async (body) => {
      const response = await tenantSkillsApi.searchSkillImports(body);
      return response.data ?? [];
    },
    ...options
  });
}

export function useOpenSkillMarkets(options?: QueryOpts<OpenSkillMarketView[]>) {
  return useQuery<OpenSkillMarketView[], ApiError>({
    queryKey: [...queryKeys.tenantSkills.skills, 'open-skill-markets'],
    queryFn: async () => {
      const response = await tenantSkillsApi.listSkillImportMarkets();
      return response.data ?? [];
    },
    ...options
  });
}

export function usePreviewSkillImport(
  options?: UseMutationOptions<SkillImportPreviewView, ApiError, SkillImportRequest>
) {
  return useMutation<SkillImportPreviewView, ApiError, SkillImportRequest>({
    mutationFn: (body) => tenantSkillsApi.previewSkillImport(body),
    ...options
  });
}

export function useImportOpenSkill(
  options?: UseMutationOptions<SkillImportResultView, ApiError, SkillImportRequest>
) {
  const qc = useQueryClient();
  return useMutation<SkillImportResultView, ApiError, SkillImportRequest>({
    mutationFn: (body) => tenantSkillsApi.importSkill(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      qc.invalidateQueries({ queryKey: queryKeys.selfSkills.skills });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useCreateAaasAgentRequest(
  options?: UseMutationOptions<AaasAgentRequestView, ApiError, CreateAaasAgentRequest>
) {
  const qc = useQueryClient();
  return useMutation<AaasAgentRequestView, ApiError, CreateAaasAgentRequest>({
    mutationFn: (body) => aaasApi.createRequest(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.aaas.requests });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Employee notifications ----

export function useAppNotifications(
  params?: { limit?: number },
  options?: QueryOpts<AppNotificationsResponse>
) {
  return useQuery<AppNotificationsResponse, ApiError>({
    queryKey: queryKeys.notifications.list(params),
    queryFn: () => notificationsApi.list(params),
    staleTime: 30_000,
    ...options
  });
}

export function useMarkAppNotificationRead(
  options?: UseMutationOptions<AppNotificationView, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<AppNotificationView, ApiError, string>({
    mutationFn: (id) => notificationsApi.markRead(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.notifications.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Tenants (center) ----

export function useTenants(options?: QueryOpts<TenantDTO[]>) {
  return useQuery<TenantDTO[], ApiError>({
    queryKey: queryKeys.tenants,
    queryFn: async () => unwrap(await tenantsApi.list()),
    ...options
  });
}

export function useTenantsTable(
  params: TableQueryParams & { status?: string },
  options?: QueryOpts<ListResponse<TenantDTO>>
) {
  return useQuery<ListResponse<TenantDTO>, ApiError>({
    queryKey: queryKeys.tables.tenants(params),
    queryFn: async () => withFallbackPagination(await tenantsApi.list(params), params),
    placeholderData: (previous) => previous,
    ...options
  });
}

export function useCreateTenant(
  options?: UseMutationOptions<TenantDTO, ApiError, CreateTenantRequest>
) {
  const qc = useQueryClient();
  return useMutation<TenantDTO, ApiError, CreateTenantRequest>({
    mutationFn: (body) => tenantsApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenants });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateTenant(
  options?: UseMutationOptions<TenantDTO, ApiError, { id: string; body: UpdateTenantRequest }>
) {
  const qc = useQueryClient();
  return useMutation<TenantDTO, ApiError, { id: string; body: UpdateTenantRequest }>({
    mutationFn: ({ id, body }) => tenantsApi.update(id, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenants });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

type SuspendTenantMutationInput =
  | string
  | {
      id: string;
      body?: SuspendTenantRequest;
    };

export function useSuspendTenant(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, SuspendTenantMutationInput>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, SuspendTenantMutationInput>({
    mutationFn: (input) =>
      typeof input === 'string'
        ? tenantsApi.suspend(input)
        : tenantsApi.suspend(input.id, input.body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenants });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useCenterTenantGovernanceConfig(
  id: string | null | undefined,
  options?: QueryOpts<TenantGovernanceConfig>
) {
  return useQuery<TenantGovernanceConfig, ApiError>({
    queryKey: queryKeys.tenantGovernanceConfig(id ?? ''),
    queryFn: () => tenantsApi.governanceConfig(id ?? ''),
    enabled: Boolean(id) && (options?.enabled ?? true),
    ...options
  });
}

export function useUpdateCenterTenantGovernanceConfig(
  options?: UseMutationOptions<
    TenantGovernanceConfig,
    ApiError,
    { id: string; body: UpdateTenantGovernanceConfigRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    TenantGovernanceConfig,
    ApiError,
    { id: string; body: UpdateTenantGovernanceConfigRequest }
  >({
    mutationFn: ({ id, body }) => tenantsApi.updateGovernanceConfig(id, body),
    onSuccess: (...args) => {
      const [, variables] = args;
      qc.invalidateQueries({ queryKey: queryKeys.tenantGovernanceConfig(variables.id) });
      qc.invalidateQueries({ queryKey: queryKeys.tenants });
      qc.invalidateQueries({ queryKey: ['tenants', 'table'] });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useCenterTenantQuota(
  id: string | null | undefined,
  options?: QueryOpts<TenantQuota>
) {
  return useQuery<TenantQuota, ApiError>({
    queryKey: queryKeys.quota.centerTenant(id ?? ''),
    queryFn: () => tenantsApi.quota(id ?? ''),
    enabled: Boolean(id) && (options?.enabled ?? true),
    ...options
  });
}

export function useUpdateCenterTenantQuota(
  options?: UseMutationOptions<
    TenantQuota,
    ApiError,
    { id: string; body: UpdateTenantQuotaRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<TenantQuota, ApiError, { id: string; body: UpdateTenantQuotaRequest }>({
    mutationFn: ({ id, body }) => tenantsApi.updateQuota(id, body),
    onSuccess: (...args) => {
      const [, variables] = args;
      qc.invalidateQueries({ queryKey: queryKeys.quota.centerTenant(variables.id) });
      qc.invalidateQueries({ queryKey: queryKeys.tenants });
      qc.invalidateQueries({ queryKey: ['usage'] });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Users (tenant) ----

export function useMembersGovernance(options?: QueryOpts<MembersGovernanceView>) {
  return useQuery<MembersGovernanceView, ApiError>({
    queryKey: queryKeys.identityGovernance.members,
    queryFn: () => identityGovernanceApi.members(),
    ...options
  });
}

export function useRoleGovernance(options?: QueryOpts<RoleGovernanceView>) {
  return useQuery<RoleGovernanceView, ApiError>({
    queryKey: queryKeys.identityGovernance.roles,
    queryFn: () => identityGovernanceApi.roles(),
    ...options
  });
}

export function useSsoGovernance(options?: QueryOpts<SSOGovernanceView>) {
  return useQuery<SSOGovernanceView, ApiError>({
    queryKey: queryKeys.identityGovernance.sso,
    queryFn: () => identityGovernanceApi.sso(),
    ...options
  });
}

export function useTeams(options?: QueryOpts<TeamGovernanceNode[]>) {
  return useQuery<TeamGovernanceNode[], ApiError>({
    queryKey: queryKeys.identityGovernance.teams,
    queryFn: async () => unwrap(await identityGovernanceApi.teams()),
    ...options
  });
}

export function useUsers(options?: QueryOpts<UserDTO[]>) {
  return useQuery<UserDTO[], ApiError>({
    queryKey: queryKeys.users,
    queryFn: async () => unwrap(await usersApi.list()),
    ...options
  });
}

export function useUsersTable(
  params: TableQueryParams & { status?: string },
  options?: QueryOpts<ListResponse<UserDTO>>
) {
  return useQuery<ListResponse<UserDTO>, ApiError>({
    queryKey: queryKeys.tables.users(params),
    queryFn: async () => withFallbackPagination(await usersApi.list(params), params),
    placeholderData: (previous) => previous,
    ...options
  });
}

export function useLoginEventsTable(
  params: LoginEventQuery,
  options?: QueryOpts<ListResponse<LoginEventDTO>>
) {
  return useQuery<ListResponse<LoginEventDTO>, ApiError>({
    queryKey: queryKeys.loginEvents.list(params),
    queryFn: async () => withFallbackPagination(await loginEventsApi.list(params), params),
    placeholderData: (previous) => previous,
    ...options
  });
}

export function useCreateUser(
  options?: UseMutationOptions<CreateUserResponse, ApiError, CreateUserRequest>
) {
  const qc = useQueryClient();
  return useMutation<CreateUserResponse, ApiError, CreateUserRequest>({
    mutationFn: (body) => usersApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.users });
      qc.invalidateQueries({ queryKey: queryKeys.defaultInitialPassword });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useCreateTeam(
  options?: UseMutationOptions<TeamGovernanceNode, ApiError, TeamRequest>
) {
  const qc = useQueryClient();
  return useMutation<TeamGovernanceNode, ApiError, TeamRequest>({
    mutationFn: (body) => identityGovernanceApi.createTeam(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.teams });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateTeam(
  options?: UseMutationOptions<TeamGovernanceNode, ApiError, { id: string; body: TeamRequest }>
) {
  const qc = useQueryClient();
  return useMutation<TeamGovernanceNode, ApiError, { id: string; body: TeamRequest }>({
    mutationFn: ({ id, body }) => identityGovernanceApi.updateTeam(id, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.teams });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteTeam(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => identityGovernanceApi.deleteTeam(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.teams });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useMoveTeamMembers(
  options?: UseMutationOptions<
    { teamId: string; memberCount: number },
    ApiError,
    { teamId: string; body: TeamMembersRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    { teamId: string; memberCount: number },
    ApiError,
    { teamId: string; body: TeamMembersRequest }
  >({
    mutationFn: ({ teamId, body }) => identityGovernanceApi.moveTeamMembers(teamId, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.teams });
      qc.invalidateQueries({ queryKey: queryKeys.users });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useRemoveTeamMember(
  options?: UseMutationOptions<
    { teamId: string; userId: string },
    ApiError,
    { teamId: string; userId: string }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    { teamId: string; userId: string },
    ApiError,
    { teamId: string; userId: string }
  >({
    mutationFn: ({ teamId, userId }) => identityGovernanceApi.removeTeamMember(teamId, userId),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.teams });
      qc.invalidateQueries({ queryKey: queryKeys.users });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useImportMembers(
  options?: UseMutationOptions<MemberImportResult, ApiError, MemberImportRequest>
) {
  const qc = useQueryClient();
  return useMutation<MemberImportResult, ApiError, MemberImportRequest>({
    mutationFn: (body) => identityGovernanceApi.importMembers(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.users });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.roles });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useMemberDeactivationImpact(
  id: string | undefined,
  options?: QueryOpts<MemberDeactivationImpact>
) {
  return useQuery<MemberDeactivationImpact, ApiError>({
    queryKey: queryKeys.identityGovernance.memberImpact(id ?? ''),
    queryFn: () => identityGovernanceApi.memberDeactivationImpact(id!),
    enabled: Boolean(id) && (options?.enabled ?? true),
    ...options
  });
}

export function useUserDelivery(
  options?: UseMutationOptions<MemberDeliveryResponse, ApiError, string>
) {
  return useMutation<MemberDeliveryResponse, ApiError, string>({
    mutationFn: (id) => usersApi.delivery(id),
    ...options
  });
}

export function useUpdateUserRoles(
  options?: UseMutationOptions<
    UpdateUserRolesResponse,
    ApiError,
    { id: string; body: UpdateUserRolesRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    UpdateUserRolesResponse,
    ApiError,
    { id: string; body: UpdateUserRolesRequest }
  >({
    mutationFn: ({ id, body }) => usersApi.updateRoles(id, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.users });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useSuspendUser(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => usersApi.suspend(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.users });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useRestoreUser(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => usersApi.restore(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.users });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useResetUserPassword(
  options?: UseMutationOptions<UserSecurityResult, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<UserSecurityResult, ApiError, string>({
    mutationFn: (id) => usersApi.resetPassword(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.users });
      qc.invalidateQueries({ queryKey: queryKeys.loginEvents.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useClearUserLoginFailures(
  options?: UseMutationOptions<{ userId: string; cleared: boolean }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ userId: string; cleared: boolean }, ApiError, string>({
    mutationFn: (id) => usersApi.clearLoginFailures(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.users });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteUser(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => usersApi.delete(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.users });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Tenant settings ----

export function useEnterpriseAuthSettings(options?: QueryOpts<EnterpriseAuthSettings[]>) {
  return useQuery<EnterpriseAuthSettings[], ApiError>({
    queryKey: queryKeys.enterpriseAuth,
    queryFn: async () => unwrap(await enterpriseAuthApi.list()),
    ...options
  });
}

export function useTenantEmailDomains(options?: QueryOpts<string[]>) {
  return useQuery<string[], ApiError>({
    queryKey: queryKeys.tenantEmailDomains,
    queryFn: async () => (await enterpriseAuthApi.listEmailDomains()).domains ?? [],
    ...options
  });
}

export function useReplaceTenantEmailDomains(
  options?: UseMutationOptions<string[], ApiError, string[]>
) {
  const qc = useQueryClient();
  return useMutation<string[], ApiError, string[]>({
    mutationFn: async (domains) =>
      (await enterpriseAuthApi.replaceEmailDomains(domains)).domains ?? [],
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenantEmailDomains });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDefaultInitialPasswordStatus(options?: QueryOpts<DefaultInitialPasswordStatus>) {
  return useQuery<DefaultInitialPasswordStatus, ApiError>({
    queryKey: queryKeys.defaultInitialPassword,
    queryFn: () => defaultInitialPasswordApi.status(),
    ...options
  });
}

export function useSetDefaultInitialPassword(
  options?: UseMutationOptions<DefaultInitialPasswordStatus, ApiError, { password: string }>
) {
  const qc = useQueryClient();
  return useMutation<DefaultInitialPasswordStatus, ApiError, { password: string }>({
    mutationFn: (body) => defaultInitialPasswordApi.set(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.defaultInitialPassword });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function usePlatformFeishuOAuth(options?: QueryOpts<PlatformEnterpriseOAuthSettings>) {
  return useQuery<PlatformEnterpriseOAuthSettings, ApiError>({
    queryKey: queryKeys.platformFeishuOAuth,
    queryFn: () => enterpriseAuthApi.getPlatformFeishu(),
    ...options
  });
}

export function useUpdatePlatformFeishuOAuth(
  options?: UseMutationOptions<
    PlatformEnterpriseOAuthSettings,
    ApiError,
    UpdatePlatformEnterpriseOAuthRequest
  >
) {
  const qc = useQueryClient();
  return useMutation<
    PlatformEnterpriseOAuthSettings,
    ApiError,
    UpdatePlatformEnterpriseOAuthRequest
  >({
    mutationFn: (body) => enterpriseAuthApi.updatePlatformFeishu(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.platformFeishuOAuth });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useLoginConfig(options?: QueryOpts<PublicLoginConfig>) {
  return useQuery<PublicLoginConfig, ApiError>({
    queryKey: queryKeys.loginConfig,
    queryFn: () => authApi.getLoginConfig(),
    staleTime: 60_000,
    ...options
  });
}

export function useLoginHosts(options?: QueryOpts<{ items: LoginHost[] }>) {
  return useQuery<{ items: LoginHost[] }, ApiError>({
    queryKey: queryKeys.loginHosts.all,
    queryFn: () => loginHostsApi.list(),
    ...options
  });
}

export function useLoginHost(hostId: string, options?: QueryOpts<LoginHost>) {
  return useQuery<LoginHost, ApiError>({
    queryKey: queryKeys.loginHosts.detail(hostId),
    queryFn: () => loginHostsApi.get(hostId),
    enabled: Boolean(hostId),
    ...options
  });
}

export function useCreateLoginHost(
  options?: UseMutationOptions<LoginHost, ApiError, CreateLoginHostRequest>
) {
  const qc = useQueryClient();
  return useMutation<LoginHost, ApiError, CreateLoginHostRequest>({
    mutationFn: (body) => loginHostsApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.loginHosts.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateLoginHost(
  options?: UseMutationOptions<
    LoginHost,
    ApiError,
    { hostId: string; body: UpdateLoginHostRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<LoginHost, ApiError, { hostId: string; body: UpdateLoginHostRequest }>({
    mutationFn: ({ hostId, body }) => loginHostsApi.update(hostId, body),
    onSuccess: (...args) => {
      const [data] = args;
      qc.invalidateQueries({ queryKey: queryKeys.loginHosts.all });
      qc.setQueryData(queryKeys.loginHosts.detail(data.id), data);
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useLoginHostOAuth(
  hostId: string,
  provider: HostOAuthProvider,
  options?: QueryOpts<HostOAuthSettings>
) {
  return useQuery<HostOAuthSettings, ApiError>({
    queryKey: queryKeys.loginHosts.oauth(hostId, provider),
    queryFn: () => loginHostsApi.getOAuth(hostId, provider),
    enabled: Boolean(hostId),
    ...options
  });
}

export function useMyExternalIdentities(options?: QueryOpts<ExternalIdentityListResponse>) {
  return useQuery<ExternalIdentityListResponse, ApiError>({
    queryKey: ['self', 'external-identities'],
    queryFn: () => authApi.listMyExternalIdentities(),
    ...options
  });
}

export function useUnbindMyExternalIdentity(options?: UseMutationOptions<void, ApiError, string>) {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (provider) => authApi.unbindMyExternalIdentity(provider),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: ['self', 'external-identities'] });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useIssueChannelBinding(
  options?: UseMutationOptions<
    { provider: string; code: string; expiresInSeconds: number },
    ApiError,
    'wechat' | 'telegram'
  >
) {
  return useMutation<
    { provider: string; code: string; expiresInSeconds: number },
    ApiError,
    'wechat' | 'telegram'
  >({
    mutationFn: (provider) => channelBindingsApi.issue(provider),
    ...options
  });
}

export function useUpdateLoginHostOAuth(
  hostId: string,
  provider: HostOAuthProvider,
  options?: UseMutationOptions<HostOAuthSettings, ApiError, UpdateHostOAuthRequest>
) {
  const qc = useQueryClient();
  return useMutation<HostOAuthSettings, ApiError, UpdateHostOAuthRequest>({
    mutationFn: (body) => loginHostsApi.updateOAuth(hostId, provider, body),
    onSuccess: (data, ...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.loginHosts.oauth(hostId, provider) });
      qc.invalidateQueries({ queryKey: queryKeys.loginHosts.detail(hostId) });
      qc.invalidateQueries({ queryKey: queryKeys.loginHosts.all });
      qc.invalidateQueries({ queryKey: queryKeys.loginConfig });
      options?.onSuccess?.(data, ...args);
    },
    ...options
  });
}

export function useTestSsoProvider(
  options?: UseMutationOptions<SSOTestResult, ApiError, EnterpriseAuthProvider>
) {
  const qc = useQueryClient();
  return useMutation<SSOTestResult, ApiError, EnterpriseAuthProvider>({
    mutationFn: (provider) => identityGovernanceApi.testSso(provider),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.sso });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useSyncSsoDryRun(
  options?: UseMutationOptions<SSOSyncDryRunResult, ApiError, EnterpriseAuthProvider>
) {
  return useMutation<SSOSyncDryRunResult, ApiError, EnterpriseAuthProvider>({
    mutationFn: (provider) => identityGovernanceApi.syncSsoDryRun(provider),
    ...options
  });
}

export function usePreviewOrgSync(
  options?: UseMutationOptions<
    OrgSyncResult,
    ApiError,
    { provider: 'feishu' | 'dingtalk'; strategy?: OrgSyncStrategy; targetTeamId?: string }
  >
) {
  return useMutation<
    OrgSyncResult,
    ApiError,
    { provider: 'feishu' | 'dingtalk'; strategy?: OrgSyncStrategy; targetTeamId?: string }
  >({
    mutationFn: ({ provider, strategy = 'merge', targetTeamId = '' }) =>
      identityGovernanceApi.previewOrgSync(provider, strategy, targetTeamId),
    ...options
  });
}

export function useApplyOrgSync(
  options?: UseMutationOptions<
    OrgSyncResult,
    ApiError,
    {
      provider: 'feishu' | 'dingtalk';
      strategy?: OrgSyncStrategy;
      confirmReplace?: boolean;
      snapshotDigest: string;
      targetTeamId?: string;
    }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    OrgSyncResult,
    ApiError,
    {
      provider: 'feishu' | 'dingtalk';
      strategy?: OrgSyncStrategy;
      confirmReplace?: boolean;
      snapshotDigest: string;
      targetTeamId?: string;
    }
  >({
    mutationFn: ({
      provider,
      strategy = 'merge',
      confirmReplace = false,
      snapshotDigest,
      targetTeamId = ''
    }) =>
      identityGovernanceApi.applyOrgSync(
        provider,
        strategy,
        confirmReplace,
        snapshotDigest,
        targetTeamId
      ),
    ...options,
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.teams });
      qc.invalidateQueries({ queryKey: queryKeys.users });
      options?.onSuccess?.(...args);
    }
  });
}

export function useImportOrgWorkbook(
  options?: UseMutationOptions<
    OrgSyncResult,
    ApiError,
    {
      file: File;
      apply: boolean;
      strategy?: OrgSyncStrategy;
      confirmReplace?: boolean;
      externalOrgId?: string;
      snapshotDigest?: string;
      targetTeamId?: string;
    }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    OrgSyncResult,
    ApiError,
    {
      file: File;
      apply: boolean;
      strategy?: OrgSyncStrategy;
      confirmReplace?: boolean;
      externalOrgId?: string;
      snapshotDigest?: string;
      targetTeamId?: string;
    }
  >({
    mutationFn: ({
      file,
      apply,
      strategy = 'merge',
      confirmReplace = false,
      externalOrgId = '',
      snapshotDigest = '',
      targetTeamId = ''
    }) =>
      identityGovernanceApi.importOrgWorkbook(
        file,
        apply,
        strategy,
        confirmReplace,
        externalOrgId,
        snapshotDigest,
        targetTeamId
      ),
    ...options,
    onSuccess: (data, ...args) => {
      if (data.mode === 'apply') {
        qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.teams });
        qc.invalidateQueries({ queryKey: queryKeys.users });
      }
      options?.onSuccess?.(data, ...args);
    }
  });
}

export function useRotateSsoCertificate(
  options?: UseMutationOptions<SSOCertificateRotationResult, ApiError, EnterpriseAuthProvider>
) {
  const qc = useQueryClient();
  return useMutation<SSOCertificateRotationResult, ApiError, EnterpriseAuthProvider>({
    mutationFn: (provider) => identityGovernanceApi.rotateSsoCertificate(provider),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.enterpriseAuth });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.sso });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDisableSsoProvider(
  options?: UseMutationOptions<EnterpriseAuthSettings, ApiError, EnterpriseAuthProvider>
) {
  const qc = useQueryClient();
  return useMutation<EnterpriseAuthSettings, ApiError, EnterpriseAuthProvider>({
    mutationFn: (provider) => identityGovernanceApi.disableSso(provider),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.enterpriseAuth });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.sso });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateEnterpriseAuthSettings(
  options?: UseMutationOptions<
    EnterpriseAuthSettings,
    ApiError,
    { provider: EnterpriseAuthProvider; body: UpdateEnterpriseAuthSettingsRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    EnterpriseAuthSettings,
    ApiError,
    { provider: EnterpriseAuthProvider; body: UpdateEnterpriseAuthSettingsRequest }
  >({
    mutationFn: ({ provider, body }) => enterpriseAuthApi.update(provider, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.enterpriseAuth });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.sso });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useServiceAccountGovernance(options?: QueryOpts<APIKeyGovernanceView>) {
  return useQuery<APIKeyGovernanceView, ApiError>({
    queryKey: queryKeys.serviceAccounts.governance,
    queryFn: () => serviceAccountsApi.governance(),
    ...options
  });
}

export function useGatewaySecurityPolicy(options?: QueryOpts<GatewaySecurityPolicyView>) {
  return useQuery<GatewaySecurityPolicyView, ApiError>({
    queryKey: queryKeys.gatewaySecurity.policy,
    queryFn: () => gatewaySecurityApi.get(),
    ...options
  });
}

export function useUpdateGatewaySecurityPolicy(
  options?: UseMutationOptions<
    GatewaySecurityPolicyView,
    ApiError,
    UpdateGatewaySecurityPolicyRequest
  >
) {
  const qc = useQueryClient();
  return useMutation<GatewaySecurityPolicyView, ApiError, UpdateGatewaySecurityPolicyRequest>({
    mutationFn: (body) => gatewaySecurityApi.update(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.gatewaySecurity.policy });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useCreateServiceAccount(
  options?: UseMutationOptions<ServiceAccountView, ApiError, UpsertServiceAccountRequest>
) {
  const qc = useQueryClient();
  return useMutation<ServiceAccountView, ApiError, UpsertServiceAccountRequest>({
    mutationFn: (body) => serviceAccountsApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.serviceAccounts.governance });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateServiceAccount(
  options?: UseMutationOptions<
    ServiceAccountView,
    ApiError,
    { id: string; body: UpsertServiceAccountRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    ServiceAccountView,
    ApiError,
    { id: string; body: UpsertServiceAccountRequest }
  >({
    mutationFn: ({ id, body }) => serviceAccountsApi.update(id, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.serviceAccounts.governance });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useCreateServiceAccountKey(
  options?: UseMutationOptions<
    TenantAPIKeyCreatedResponse,
    ApiError,
    { serviceAccountId: string; body: CreateTenantAPIKeyRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    TenantAPIKeyCreatedResponse,
    ApiError,
    { serviceAccountId: string; body: CreateTenantAPIKeyRequest }
  >({
    mutationFn: ({ serviceAccountId, body }) =>
      serviceAccountsApi.createKey(serviceAccountId, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.serviceAccounts.governance });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useRotateServiceAccountKey(
  options?: UseMutationOptions<
    TenantAPIKeyCreatedResponse,
    ApiError,
    { id: string; body?: RotateTenantAPIKeyRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    TenantAPIKeyCreatedResponse,
    ApiError,
    { id: string; body?: RotateTenantAPIKeyRequest }
  >({
    mutationFn: ({ id, body }) => serviceAccountsApi.rotateKey(id, body ?? {}),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.serviceAccounts.governance });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useRevokeServiceAccountKey(
  options?: UseMutationOptions<TenantAPIKeyView, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<TenantAPIKeyView, ApiError, string>({
    mutationFn: (id) => serviceAccountsApi.revokeKey(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.serviceAccounts.governance });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Providers ----

export function useModelSpecs(options?: QueryOpts<ModelSpecView[]>) {
  return useQuery<ModelSpecView[], ApiError>({
    queryKey: queryKeys.modelAssets.models,
    queryFn: async () => unwrap(await modelAssetsApi.listModels()),
    staleTime: 5 * 60_000,
    ...options
  });
}

export function usePlatformModelSpecs(options?: QueryOpts<ModelSpecView[]>) {
  return useQuery<ModelSpecView[], ApiError>({
    queryKey: queryKeys.platformModelSpecs.all,
    queryFn: async () => unwrap(await platformModelSpecsApi.list()),
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    ...options
  });
}

export function useCreatePlatformModelSpec(
  options?: UseMutationOptions<ModelSpecView, ApiError, UpsertModelSpecRequest>
) {
  const qc = useQueryClient();
  return useMutation<ModelSpecView, ApiError, UpsertModelSpecRequest>({
    mutationFn: (body) => platformModelSpecsApi.create(body),
    onSuccess: (...args) => {
      invalidateModelSpecQueries(qc);
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdatePlatformModelSpec(
  options?: UseMutationOptions<
    ModelSpecView,
    ApiError,
    { id: string; body: UpsertModelSpecRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<ModelSpecView, ApiError, { id: string; body: UpsertModelSpecRequest }>({
    mutationFn: ({ id, body }) => platformModelSpecsApi.update(id, body),
    onSuccess: (...args) => {
      invalidateModelSpecQueries(qc);
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeletePlatformModelSpec(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => platformModelSpecsApi.delete(id),
    onSuccess: (...args) => {
      invalidateModelSpecQueries(qc);
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

function invalidateModelSpecQueries(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: queryKeys.platformModelSpecs.all });
  queryClient.invalidateQueries({ queryKey: queryKeys.modelAssets.models });
  queryClient.invalidateQueries({ queryKey: queryKeys.selfMaas.modelSpecs });
}

export function useProtocolSpecs(options?: QueryOpts<ProtocolSpecView[]>) {
  return useQuery<ProtocolSpecView[], ApiError>({
    queryKey: queryKeys.modelAssets.protocols,
    queryFn: async () => unwrap(await modelAssetsApi.listProtocols()),
    staleTime: 5 * 60_000,
    ...options
  });
}

export function useProviders(options?: QueryOpts<ProviderView[]>) {
  return useQuery<ProviderView[], ApiError>({
    queryKey: queryKeys.providers,
    queryFn: async () => unwrap(await providersApi.list()),
    ...options
  });
}

export function useProvidersTable(
  params: TableQueryParams & { kind?: ProviderView['kind']; status?: string },
  options?: QueryOpts<ListResponse<ProviderView>>
) {
  return useQuery<ListResponse<ProviderView>, ApiError>({
    queryKey: queryKeys.tables.providers(params),
    queryFn: async () => withFallbackPagination(await providersApi.list(params), params),
    placeholderData: (previous) => previous,
    ...options
  });
}

export function useCreateProvider(
  options?: UseMutationOptions<ProviderView, ApiError, CreateProviderRequest>
) {
  const qc = useQueryClient();
  return useMutation<ProviderView, ApiError, CreateProviderRequest>({
    mutationFn: (body) => providersApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.providers });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateProvider(
  options?: UseMutationOptions<ProviderView, ApiError, { id: string; body: UpdateProviderRequest }>
) {
  const qc = useQueryClient();
  return useMutation<ProviderView, ApiError, { id: string; body: UpdateProviderRequest }>({
    mutationFn: ({ id, body }) => providersApi.update(id, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.providers });
      qc.invalidateQueries({ queryKey: queryKeys.catalog });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteProvider(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => providersApi.delete(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.providers });
      qc.invalidateQueries({ queryKey: queryKeys.catalog });
      qc.invalidateQueries({ queryKey: queryKeys.grants });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useProviderProtocolChecks(
  providerId: string | undefined,
  options?: QueryOpts<ProviderProtocolCheckEvidence[]>
) {
  return useQuery<ProviderProtocolCheckEvidence[], ApiError>({
    queryKey: queryKeys.providerProtocolChecks(providerId ?? ''),
    queryFn: async () => unwrap(await providersApi.listProtocolChecks(providerId as string)),
    enabled: Boolean(providerId),
    ...options
  });
}

export function useCheckProviderProtocol(
  options?: UseMutationOptions<
    ProviderProtocolCheckResult,
    ApiError,
    { providerId: string; protocol: ModelProtocol }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    ProviderProtocolCheckResult,
    ApiError,
    { providerId: string; protocol: ModelProtocol }
  >({
    ...options,
    mutationFn: ({ providerId, protocol }) => providersApi.checkProtocol(providerId, protocol),
    onSuccess: (...args) => {
      qc.invalidateQueries({
        queryKey: queryKeys.providerProtocolChecks(args[1].providerId)
      });
      options?.onSuccess?.(...args);
    }
  });
}

export function useCheckProviderModels(
  options?: UseMutationOptions<DiscoverProviderModelsResponse, ApiError, string>
) {
  return useMutation<DiscoverProviderModelsResponse, ApiError, string>({
    mutationFn: (providerId) => providersApi.checkModels(providerId),
    ...options
  });
}

// ---- Catalog ----

export function useCatalog(options?: QueryOpts<CatalogView[]>) {
  return useQuery<CatalogView[], ApiError>({
    queryKey: queryKeys.catalog,
    queryFn: async () => unwrap(await catalogApi.list()),
    ...options
  });
}

export function useCatalogTable(
  params: TableQueryParams & { providerId?: string; status?: string; modelSource?: string },
  options?: QueryOpts<ListResponse<CatalogView>>
) {
  return useQuery<ListResponse<CatalogView>, ApiError>({
    queryKey: queryKeys.tables.catalog(params),
    queryFn: async () => withFallbackPagination(await catalogApi.list(params), params),
    placeholderData: (previous) => previous,
    ...options
  });
}

export function useCreateCatalog(
  options?: UseMutationOptions<CatalogView, ApiError, CreateCatalogRequest>
) {
  const qc = useQueryClient();
  return useMutation<CatalogView, ApiError, CreateCatalogRequest>({
    mutationFn: (body) => catalogApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.catalog });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateCatalog(
  options?: UseMutationOptions<CatalogView, ApiError, { id: string; body: UpdateCatalogRequest }>
) {
  const qc = useQueryClient();
  return useMutation<CatalogView, ApiError, { id: string; body: UpdateCatalogRequest }>({
    mutationFn: ({ id, body }) => catalogApi.update(id, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.catalog });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteCatalog(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => catalogApi.delete(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.catalog });
      qc.invalidateQueries({ queryKey: queryKeys.grants });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useProviderRoutes(catalogId?: string, options?: QueryOpts<ProviderRouteView[]>) {
  return useQuery<ProviderRouteView[], ApiError>({
    queryKey: queryKeys.providerRoutes.forCatalog(catalogId ?? 'none'),
    queryFn: async () => unwrap(await catalogApi.listRoutes(catalogId ?? '')),
    enabled: Boolean(catalogId),
    retry: false,
    ...options
  });
}

export function useCreateProviderRoute(
  catalogId: string,
  options?: UseMutationOptions<ProviderRouteView, ApiError, ProviderRouteMutationRequest>
) {
  const qc = useQueryClient();
  return useMutation<ProviderRouteView, ApiError, ProviderRouteMutationRequest>({
    mutationFn: (body) => catalogApi.createRoute(catalogId, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.providerRoutes.forCatalog(catalogId) });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateProviderRoute(
  catalogId: string,
  options?: UseMutationOptions<
    ProviderRouteView,
    ApiError,
    { routeId: string; body: ProviderRouteMutationRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    ProviderRouteView,
    ApiError,
    { routeId: string; body: ProviderRouteMutationRequest }
  >({
    mutationFn: ({ routeId, body }) => catalogApi.updateRoute(routeId, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.providerRoutes.forCatalog(catalogId) });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteProviderRoute(
  catalogId: string,
  options?: UseMutationOptions<void, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (routeId) => catalogApi.deleteRoute(routeId),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.providerRoutes.forCatalog(catalogId) });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useProtocolRouteGraph(catalogId?: string, options?: QueryOpts<ProtocolRouteGraph>) {
  return useQuery<ProtocolRouteGraph, ApiError>({
    queryKey: queryKeys.protocolRouteGraph.forCatalog(catalogId ?? 'none'),
    queryFn: async () => catalogApi.getProtocolRouteGraph(catalogId ?? ''),
    enabled: Boolean(catalogId),
    retry: false,
    ...options
  });
}

export function useUpdateProtocolRouteGraph(
  catalogId: string,
  options?: UseMutationOptions<ProtocolRouteGraph, ApiError, ProtocolRouteGraph>
) {
  const qc = useQueryClient();
  return useMutation<ProtocolRouteGraph, ApiError, ProtocolRouteGraph>({
    mutationFn: (body) => catalogApi.putProtocolRouteGraph(catalogId, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.protocolRouteGraph.forCatalog(catalogId) });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useVerifyProtocolRouteGraph(
  catalogId: string,
  options?: UseMutationOptions<
    ProtocolRouteGraphVerifyResult,
    ApiError,
    ProtocolRouteGraph | undefined
  >
) {
  return useMutation<ProtocolRouteGraphVerifyResult, ApiError, ProtocolRouteGraph | undefined>({
    mutationFn: (body) => catalogApi.verifyProtocolRouteGraph(catalogId, body),
    ...options
  });
}

export function useSelfProtocolRouteGraph(
  modelId?: string,
  options?: QueryOpts<ProtocolRouteGraph>
) {
  return useQuery<ProtocolRouteGraph, ApiError>({
    queryKey: queryKeys.protocolRouteGraph.self(modelId ?? 'none'),
    queryFn: async () => selfModelsApi.getProtocolRouteGraph(modelId ?? ''),
    enabled: Boolean(modelId),
    retry: false,
    ...options
  });
}

// ---- Global tags ----

export function useGlobalTags(
  params?: TableQueryParams & { type?: GlobalTagType; status?: GlobalTagStatus },
  options?: QueryOpts<GlobalTagView[]>
) {
  return useQuery<GlobalTagView[], ApiError>({
    queryKey: queryKeys.tags.list(params),
    queryFn: async () => unwrap(await tagsApi.list(params)),
    staleTime: 60_000,
    ...options
  });
}

export function useGlobalTagsTable(
  params: TableQueryParams & { type?: GlobalTagType; status?: GlobalTagStatus },
  options?: QueryOpts<ListResponse<GlobalTagView>>
) {
  return useQuery<ListResponse<GlobalTagView>, ApiError>({
    queryKey: queryKeys.tables.tags(params),
    queryFn: async () => withFallbackPagination(await tagsApi.list(params), params),
    placeholderData: (previous) => previous,
    ...options
  });
}

export function useCreateGlobalTag(
  options?: UseMutationOptions<GlobalTagView, ApiError, CreateGlobalTagRequest>
) {
  const qc = useQueryClient();
  return useMutation<GlobalTagView, ApiError, CreateGlobalTagRequest>({
    mutationFn: (body) => tagsApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tags.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateGlobalTag(
  options?: UseMutationOptions<
    GlobalTagView,
    ApiError,
    { id: string; body: UpdateGlobalTagRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<GlobalTagView, ApiError, { id: string; body: UpdateGlobalTagRequest }>({
    mutationFn: ({ id, body }) => tagsApi.update(id, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tags.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteGlobalTag(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => tagsApi.delete(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tags.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Self MaaS personal resources ----

export function useSelfMaasModelSpecs(options?: QueryOpts<ModelSpecView[]>) {
  return useQuery<ModelSpecView[], ApiError>({
    queryKey: queryKeys.selfMaas.modelSpecs,
    queryFn: async () => unwrap(await selfMaasModelAssetsApi.listModels()),
    staleTime: 5 * 60_000,
    ...options
  });
}

export function useSelfMaasProtocolSpecs(options?: QueryOpts<ProtocolSpecView[]>) {
  return useQuery<ProtocolSpecView[], ApiError>({
    queryKey: queryKeys.selfMaas.protocolSpecs,
    queryFn: async () => unwrap(await selfMaasModelAssetsApi.listProtocols()),
    staleTime: 5 * 60_000,
    ...options
  });
}

export function useSelfMaasProviders(options?: QueryOpts<SelfMaasProviderView[]>) {
  return useQuery<SelfMaasProviderView[], ApiError>({
    queryKey: queryKeys.selfMaas.providers,
    queryFn: async () => unwrap(await selfMaasProvidersApi.list()),
    ...options
  });
}

export function useCreateSelfMaasProvider(
  options?: UseMutationOptions<SelfMaasProviderView, ApiError, CreateProviderRequest>
) {
  const qc = useQueryClient();
  return useMutation<SelfMaasProviderView, ApiError, CreateProviderRequest>({
    mutationFn: (body) => selfMaasProvidersApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.selfMaas.providers });
      qc.invalidateQueries({ queryKey: queryKeys.selfMaas.models });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateSelfMaasProvider(
  options?: UseMutationOptions<
    SelfMaasProviderView,
    ApiError,
    { id: string; body: UpdateProviderRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<SelfMaasProviderView, ApiError, { id: string; body: UpdateProviderRequest }>({
    mutationFn: ({ id, body }) => selfMaasProvidersApi.update(id, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.selfMaas.providers });
      qc.invalidateQueries({ queryKey: queryKeys.selfMaas.models });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteSelfMaasProvider(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => selfMaasProvidersApi.delete(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.selfMaas.all });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useSelfMaasModels(options?: QueryOpts<SelfMaasCatalogView[]>) {
  return useQuery<SelfMaasCatalogView[], ApiError>({
    queryKey: queryKeys.selfMaas.models,
    queryFn: async () => unwrap(await selfMaasCatalogApi.list()),
    ...options
  });
}

export function useCreateSelfMaasModel(
  options?: UseMutationOptions<SelfMaasCatalogView, ApiError, CreateCatalogRequest>
) {
  const qc = useQueryClient();
  return useMutation<SelfMaasCatalogView, ApiError, CreateCatalogRequest>({
    mutationFn: (body) => selfMaasCatalogApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.selfMaas.models });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateSelfMaasModel(
  options?: UseMutationOptions<
    SelfMaasCatalogView,
    ApiError,
    { id: string; body: UpdateCatalogRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<SelfMaasCatalogView, ApiError, { id: string; body: UpdateCatalogRequest }>({
    mutationFn: ({ id, body }) => selfMaasCatalogApi.update(id, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.selfMaas.models });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteSelfMaasModel(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => selfMaasCatalogApi.delete(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.selfMaas.models });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Grants ----

export function useGrants(options?: QueryOpts<GrantView[]>) {
  return useQuery<GrantView[], ApiError>({
    queryKey: queryKeys.grants,
    queryFn: async () => unwrap(await grantsApi.list()),
    ...options
  });
}

export function useCreateGrant(
  options?: UseMutationOptions<GrantView, ApiError, CreateGrantRequest>
) {
  const qc = useQueryClient();
  return useMutation<GrantView, ApiError, CreateGrantRequest>({
    mutationFn: (body) => grantsApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.grants });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteGrant(
  options?: UseMutationOptions<{ id: string; status: string }, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, string>({
    mutationFn: (id) => grantsApi.delete(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.grants });
      qc.invalidateQueries({ queryKey: queryKeys.selfModels });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Self authorized models ----

export function useSelfModels(options?: SelfModelsQueryOpts) {
  const { scopeKey, ...queryOptions } = options ?? {};
  return useQuery<AuthorizedModel[], ApiError>({
    queryKey: scopeKey ? [...queryKeys.selfModels, scopeKey] : queryKeys.selfModels,
    queryFn: async () => unwrap(await selfModelsApi.list()),
    ...queryOptions
  });
}

/** Chat uses current protocol readiness without loading billing price tiers. */
export function useSelfExecutionModels(
  options?: SelfModelsQueryOpts & { includePersonalProviders?: boolean }
) {
  const { scopeKey, includePersonalProviders = false, ...queryOptions } = options ?? {};
  const directory = useQuery<AuthorizedModel[], ApiError>({
    queryKey: [...queryKeys.selfModels, 'execution', ...(scopeKey ? [scopeKey] : [])],
    queryFn: async () => unwrap(await selfModelsApi.listExecution()),
    staleTime: 60_000,
    ...queryOptions
  });
  const enabled = includePersonalProviders && queryOptions.enabled !== false;
  const providers = useSelfMaasProviders({ enabled });
  const qc = useQueryClient();
  const [requestedProviders, setRequestedProviders] = useState<string[]>([]);
  const providerQueryKey = (id: string) => [
    ...queryKeys.selfMaas.models,
    'composer',
    scopeKey ?? '',
    id
  ];
  const personalQueries = useQueries({
    queries: requestedProviders.map((providerId) => ({
      queryKey: providerQueryKey(providerId),
      // The personal catalog endpoint currently returns all owned models.
      // Keep a provider-scoped cache and filter before exposing selectable models.
      queryFn: async () => {
        const provider = providers.data?.find((item) => item.id === providerId);
        const [catalog, discovery] = await Promise.allSettled([
          selfMaasCatalogApi.list(),
          provider?.status === 'active' && provider.credentialStatus === 'ok'
            ? selfMaasProvidersApi.discoverModels(providerId)
            : Promise.resolve({ data: [] })
        ]);
        if (catalog.status === 'rejected' && discovery.status === 'rejected')
          throw discovery.reason;
        return {
          models:
            catalog.status === 'fulfilled'
              ? unwrap(catalog.value).filter((model) => model.providerId === providerId)
              : [],
          discovered: discovery.status === 'fulfilled' ? (discovery.value.data ?? []) : [],
          warning:
            discovery.status === 'rejected'
              ? '供应商模型发现失败，可点击供应商重试；已添加的模型仍可使用。'
              : undefined
        };
      },
      enabled: enabled && Boolean(providers.data?.some((provider) => provider.id === providerId)),
      staleTime: 60_000
    })),
    combine: (results) =>
      results.map((result) => ({
        data: result.data,
        isSuccess: result.isSuccess,
        isFetching: result.isFetching,
        isError: result.isError
      }))
  });
  const personalProviders = enabled
    ? (providers.data ?? []).map((provider) => {
        const query = personalQueries[requestedProviders.indexOf(provider.id)];
        return {
          id: provider.id,
          name: provider.name,
          providerKey: provider.providerKey,
          personal: true,
          modelsLoaded: query?.isSuccess ?? false,
          loading: Boolean(query?.isFetching),
          error: query?.isError ? '个人模型加载失败，请重试' : undefined,
          warning: query?.data?.warning
        };
      })
    : [];
  const data = useMemo(() => {
    const merged = new Map<string, ComposerExecutionModel>();
    const loadedProviders = new Set(
      enabled ? requestedProviders.filter((_, index) => personalQueries[index]?.isSuccess) : []
    );
    for (const model of directory.data ?? []) {
      if (loadedProviders.has(model.providerId)) continue;
      merged.set(model.modelCatalogId || model.modelId, model);
    }
    if (enabled) {
      for (const [index, query] of personalQueries.entries()) {
        const provider = providers.data?.find((item) => item.id === requestedProviders[index]);
        if (!provider) continue;
        for (const model of query.data?.models ?? []) {
          const provider = providers.data?.find((item) => item.id === model.providerId);
          if (!provider) continue;
          merged.set(model.id, {
            ...directory.data?.find((item) => item.modelCatalogId === model.id),
            ...model,
            modelCatalogId: model.id,
            providerName: provider.name,
            providerKey: provider.providerKey,
            providerKind: model.providerKind || provider.providerKey || '',
            baseUrl: provider.baseUrl,
            unavailableReason:
              provider.status !== 'active'
                ? '供应商已停用'
                : provider.credentialStatus !== 'ok'
                  ? '请先在个人供应商中配置有效凭据'
                  : model.status !== 'enabled'
                    ? '模型已停用'
                    : undefined
          });
        }
        const savedIds = new Set((query.data?.models ?? []).map((model) => model.upstreamModelId));
        for (const discovered of query.data?.discovered ?? []) {
          if (savedIds.has(discovered.id)) continue;
          const model = discoveredComposerModel(provider, discovered);
          merged.set(model.modelId, model);
        }
      }
    }
    return [...merged.values()];
  }, [directory.data, enabled, personalQueries, providers.data, requestedProviders]);

  function loadProviderModels(providerId: string) {
    if (!enabled || !providers.data?.some((provider) => provider.id === providerId)) return;
    setRequestedProviders((current) =>
      current.includes(providerId) ? current : [...current, providerId]
    );
    void qc.invalidateQueries({ queryKey: providerQueryKey(providerId), exact: true });
  }

  return {
    ...directory,
    data: directory.data || enabled ? data : undefined,
    providers: personalProviders,
    providersError: enabled && providers.isError ? '个人供应商加载失败' : undefined,
    reloadProviders: () => enabled && void providers.refetch(),
    loadProviderModels
  };
}

interface SelfModelsAuthoringQueryOpts extends QueryOpts<AuthorizedModelAuthoringView[]> {
  scopeKey?: string;
}

/** Authoring picker models for Agent/Workflow studio (`view=authoring`). */
export function useSelfModelsAuthoring(options?: SelfModelsAuthoringQueryOpts) {
  const { scopeKey, ...queryOptions } = options ?? {};
  return useQuery<AuthorizedModelAuthoringView[], ApiError>({
    queryKey: scopeKey
      ? [...queryKeys.selfModelsAuthoring, scopeKey]
      : queryKeys.selfModelsAuthoring,
    queryFn: async () => unwrap(await selfModelsApi.listAuthoring()),
    staleTime: 60_000,
    ...queryOptions
  });
}

export function useSelfModelRevisions(
  modelId?: string,
  options?: QueryOpts<AuthorizedModelRevisionView[]>
) {
  return useQuery<AuthorizedModelRevisionView[], ApiError>({
    queryKey: [...queryKeys.selfModels, 'revisions', modelId ?? ''],
    queryFn: async () => unwrap(await selfModelsApi.listRevisions(modelId ?? '')),
    ...options,
    enabled: Boolean(modelId) && (options?.enabled ?? true)
  });
}

// ---- MaaS gateway API keys ----

export function useGatewayAPIKeys(
  purpose?: GatewayAPIKeyPurpose,
  options?: QueryOpts<GatewayAPIKeyView[]>
) {
  return useQuery<GatewayAPIKeyView[], ApiError>({
    queryKey: queryKeys.gatewayAPIKeys.list(purpose),
    queryFn: async () => unwrap(await gatewayAPIKeysApi.list(purpose)),
    ...options
  });
}

export function useCreateGatewayAPIKey(
  options?: UseMutationOptions<CreateGatewayAPIKeyResponse, ApiError, CreateGatewayAPIKeyRequest>
) {
  const qc = useQueryClient();
  return useMutation<CreateGatewayAPIKeyResponse, ApiError, CreateGatewayAPIKeyRequest>({
    mutationFn: (body) => gatewayAPIKeysApi.create(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.gatewayAPIKeys.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteGatewayAPIKey(
  options?: UseMutationOptions<GatewayAPIKeyView, ApiError, string>
) {
  const qc = useQueryClient();
  return useMutation<GatewayAPIKeyView, ApiError, string>({
    mutationFn: (id) => gatewayAPIKeysApi.delete(id),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.gatewayAPIKeys.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export const useRevokeGatewayAPIKey = useDeleteGatewayAPIKey;

// ---- Agent conversations ----

export function useAgentRuntimeConfig(
  params?: { id?: string },
  options?: QueryOpts<AgentRuntimeConfig>
) {
  const normalizedParams = {
    id: params?.id?.trim() || undefined
  };
  const queryParams = normalizedParams.id ? normalizedParams : undefined;
  return useQuery<AgentRuntimeConfig, ApiError>({
    queryKey: queryKeys.agent.runtimeConfig(queryParams),
    queryFn: () => agentApi.runtimeConfig(queryParams),
    ...options
  });
}

export function useAgentConversations(
  agentID?: string,
  search?: string,
  options?: QueryOpts<AgentConversation[]>
) {
  const params = { agentId: agentID?.trim() || undefined, search: search?.trim() || undefined };
  return useQuery<AgentConversation[], ApiError>({
    queryKey: queryKeys.agent.conversations(params),
    queryFn: async () => unwrap(await agentApi.listConversations(params)),
    ...options
  });
}

export function useAgentConversation(
  id: string | undefined,
  agentID?: string,
  options?: QueryOpts<AgentConversationDetail>
) {
  const normalizedAgentID = agentID?.trim() || undefined;
  return useQuery<AgentConversationDetail, ApiError>({
    queryKey: queryKeys.agent.conversation(id ?? '', normalizedAgentID),
    queryFn: () =>
      agentApi.getConversation(id!, normalizedAgentID ? { agentId: normalizedAgentID } : undefined),
    enabled: Boolean(id),
    ...options
  });
}

export function useCreateAgentConversation(
  options?: UseMutationOptions<AgentConversationDetail, ApiError, CreateAgentConversationRequest>
) {
  const qc = useQueryClient();
  return useMutation<AgentConversationDetail, ApiError, CreateAgentConversationRequest>({
    mutationFn: (body) => agentApi.createConversation(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.agent.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpdateAgentConversation(
  options?: UseMutationOptions<
    AgentConversation,
    ApiError,
    { id: string; agentID?: string; body: UpdateAgentConversationRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    AgentConversation,
    ApiError,
    { id: string; agentID?: string; body: UpdateAgentConversationRequest }
  >({
    mutationFn: ({ id, agentID, body }) =>
      agentApi.updateConversation(id, body, agentID ? { agentId: agentID } : undefined),
    onSuccess: (conversation, ...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.agent.all });
      qc.invalidateQueries({
        queryKey: queryKeys.agent.conversation(conversation.id, conversation.agentId)
      });
      options?.onSuccess?.(conversation, ...args);
    },
    ...options
  });
}

export function useCreateAgentMessage(
  options?: UseMutationOptions<
    AgentMessage,
    ApiError,
    { conversationId: string; body: CreateAgentMessageRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    AgentMessage,
    ApiError,
    { conversationId: string; body: CreateAgentMessageRequest }
  >({
    mutationFn: ({ conversationId, body }) => agentApi.createMessage(conversationId, body),
    onSuccess: (message, ...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.agent.all });
      qc.invalidateQueries({
        queryKey: queryKeys.agent.conversation(message.conversationId)
      });
      options?.onSuccess?.(message, ...args);
    },
    ...options
  });
}

export function useDeleteAgentConversation(
  options?: UseMutationOptions<
    { id: string; status: string },
    ApiError,
    { id: string; agentID?: string }
  >
) {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, { id: string; agentID?: string }>({
    mutationFn: ({ id, agentID }) =>
      agentApi.deleteConversation(id, agentID ? { agentId: agentID } : undefined),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.agent.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useCollaborationDefaultsQuery(options?: QueryOpts<CollaborationDefaultsView>) {
  return useQuery<CollaborationDefaultsView, ApiError>({
    queryKey: queryKeys.collaborationDefaults.current,
    queryFn: () => collaborationDefaultsApi.get(),
    ...options
  });
}

export { useRuntimeModes } from './runtimeModes';

export function useCollaborationPluginCatalog(options?: QueryOpts<CollaborationPluginCatalogView>) {
  return useQuery<CollaborationPluginCatalogView, ApiError>({
    queryKey: queryKeys.collaborationPluginCatalog.current,
    queryFn: () => collaborationPluginCatalogApi.get(),
    staleTime: 60_000,
    ...options
  });
}

export function useUpdateCollaborationDefaults(
  options?: UseMutationOptions<CollaborationDefaultsView, ApiError, CollaborationDefaultsView>
) {
  const qc = useQueryClient();
  return useMutation<CollaborationDefaultsView, ApiError, CollaborationDefaultsView>({
    ...options,
    mutationFn: (body) => collaborationDefaultsApi.update(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.collaborationDefaults.current });
      options?.onSuccess?.(...args);
    }
  });
}

export function useUpdateRuntimeModelPreference(
  options?: UseMutationOptions<
    RuntimeModelPreferenceView,
    ApiError,
    UpdateRuntimeModelPreferenceRequest
  >
) {
  return useMutation<RuntimeModelPreferenceView, ApiError, UpdateRuntimeModelPreferenceRequest>({
    ...options,
    mutationFn: (body) => runtimeModelPreferenceApi.update(body),
    onSuccess: (...args) => {
      options?.onSuccess?.(...args);
    }
  });
}

// ---- Usage ----

export function usePlatformUsage(params?: UsageQueryParams, options?: QueryOpts<UsageSummary>) {
  return useQuery<UsageSummary, ApiError>({
    queryKey: queryKeys.usage.platform(params),
    queryFn: () => usageApi.platformStatistics(params),
    ...options
  });
}

export function useTenantUsage(
  params?: UsageQueryParams | string,
  options?: QueryOpts<UsageSummary>
) {
  const queryParams = typeof params === 'string' ? { month: params } : params;
  return useQuery<UsageSummary, ApiError>({
    queryKey: queryKeys.usage.tenant(queryParams),
    queryFn: () => usageApi.tenantStatistics(queryParams),
    ...options
  });
}

export function useSelfUsage(
  params?: UsageQueryParams | string,
  options?: QueryOpts<UsageSummary>
) {
  const queryParams = typeof params === 'string' ? { month: params } : params;
  return useQuery<UsageSummary, ApiError>({
    queryKey: queryKeys.usage.self(queryParams),
    queryFn: () => usageApi.selfStatistics(queryParams),
    ...options
  });
}

export function useUsageHealth(
  params?: UsageQueryParams,
  options?: QueryOpts<UsageStatisticsMeta>
) {
  return useQuery<UsageStatisticsMeta, ApiError>({
    queryKey: queryKeys.usage.health(params),
    queryFn: () => usageApi.health(params),
    ...options
  });
}

export function useRecalculateUsage(
  options?: UseMutationOptions<UsageRecalculationJob, ApiError, { from: string; to: string }>
) {
  const qc = useQueryClient();
  return useMutation<UsageRecalculationJob, ApiError, { from: string; to: string }>({
    mutationFn: (body) => usageApi.recalculate(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: ['usage'] });
      qc.invalidateQueries({ queryKey: ['quota'] });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useCreateUsageExport(
  options?: UseMutationOptions<
    UsageExportJob,
    ApiError,
    { scope?: string; filters?: Record<string, unknown> }
  >
) {
  return useMutation<
    UsageExportJob,
    ApiError,
    { scope?: string; filters?: Record<string, unknown> }
  >({
    mutationFn: (body) => usageApi.createExport(body),
    ...options
  });
}

export function useUsageExportDetail(id?: string, options?: QueryOpts<UsageExportDetail>) {
  return useQuery<UsageExportDetail, ApiError>({
    queryKey: queryKeys.usage.exportDetail(id ?? 'none'),
    queryFn: () => usageApi.exportDetail(id ?? ''),
    enabled: Boolean(id) && (options?.enabled ?? true),
    ...options
  });
}

export function useGatewayRequestTraces(
  params?: GatewayRequestTraceQuery,
  options?: QueryOpts<GatewayRequestTraceList>
) {
  return useQuery<GatewayRequestTraceList, ApiError>({
    queryKey: queryKeys.usage.requestTraces(params),
    queryFn: () => usageApi.requestTraces(params),
    ...options
  });
}

export function useGatewayRequestTraceStatistics(
  params?: GatewayRequestTraceQuery,
  options?: QueryOpts<GatewayRequestTraceStatistics>
) {
  return useQuery<GatewayRequestTraceStatistics, ApiError>({
    queryKey: queryKeys.usage.requestTraceStatistics(params),
    queryFn: () => usageApi.requestTraceStatistics(params),
    ...options
  });
}

export function useGatewayRequestTrace(id?: string, options?: QueryOpts<GatewayRequestTrace>) {
  return useQuery<GatewayRequestTrace, ApiError>({
    queryKey: queryKeys.usage.requestTrace(id ?? 'none'),
    queryFn: () => usageApi.requestTrace(id ?? ''),
    enabled: Boolean(id) && (options?.enabled ?? true),
    ...options
  });
}

export function useSelfGatewayRequestTrace(id?: string, options?: QueryOpts<GatewayRequestTrace>) {
  return useQuery<GatewayRequestTrace, ApiError>({
    queryKey: queryKeys.usage.selfRequestTrace(id ?? 'none'),
    queryFn: () => usageApi.selfRequestTrace(id ?? ''),
    refetchInterval: (query) => (query.state.data?.status === 'started' ? 1_000 : false),
    enabled: Boolean(id) && (options?.enabled ?? true),
    ...options
  });
}

export function useGatewayLLMContext(
  id?: string,
  params?: GatewayLLMContextQuery,
  options?: QueryOpts<GatewayLLMContextPage>
) {
  return useQuery<GatewayLLMContextPage, ApiError>({
    queryKey: queryKeys.usage.llmContext(id ?? 'none', params),
    queryFn: () => usageApi.llmContext(id ?? '', params),
    enabled: Boolean(id) && (options?.enabled ?? true),
    ...options
  });
}

// ---- Billing ----

export function useProviderBills(month?: string, options?: QueryOpts<ProviderBill[]>) {
  return useQuery<ProviderBill[], ApiError>({
    queryKey: queryKeys.billing.providerBills(month),
    queryFn: async () => unwrap(await billingApi.providerBills(month)),
    ...options
  });
}

export function useImportProviderBill(
  options?: UseMutationOptions<ProviderBill, ApiError, ImportProviderBillRequest>
) {
  const qc = useQueryClient();
  return useMutation<ProviderBill, ApiError, ImportProviderBillRequest>({
    mutationFn: (body) => billingApi.importProviderBill(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: ['billing'] });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useBillingCalibrations(month?: string, options?: QueryOpts<BillingCalibration[]>) {
  return useQuery<BillingCalibration[], ApiError>({
    queryKey: queryKeys.billing.calibrations(month),
    queryFn: async () => unwrap(await billingApi.calibrations(month)),
    ...options
  });
}

export function useExchangeRates(limit?: number, options?: QueryOpts<ExchangeRate[]>) {
  return useQuery<ExchangeRate[], ApiError>({
    queryKey: queryKeys.billing.exchangeRates(limit),
    queryFn: async () => unwrap(await billingApi.exchangeRates(limit)),
    ...options
  });
}

export function useSyncExchangeRate(
  options?: UseMutationOptions<ExchangeRate, ApiError, SyncExchangeRateRequest | undefined>
) {
  const qc = useQueryClient();
  return useMutation<ExchangeRate, ApiError, SyncExchangeRateRequest | undefined>({
    mutationFn: (body) => billingApi.syncExchangeRate(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: ['billing'] });
      qc.invalidateQueries({ queryKey: ['usage'] });
      qc.invalidateQueries({ queryKey: ['quota'] });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Quota ----

export function useTenantQuota(options?: QueryOpts<TenantQuota>) {
  return useQuery<TenantQuota, ApiError>({
    queryKey: queryKeys.quota.tenant,
    queryFn: () => quotaApi.tenant(),
    ...options
  });
}

export function useUpdateTenantQuota(
  options?: UseMutationOptions<TenantQuota, ApiError, UpdateTenantQuotaRequest>
) {
  const qc = useQueryClient();
  return useMutation<TenantQuota, ApiError, UpdateTenantQuotaRequest>({
    mutationFn: (body) => quotaApi.update(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.quota.tenant });
      qc.invalidateQueries({ queryKey: ['usage'] });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useSelfQuota(
  params?: UsageQueryParams | string,
  options?: QueryOpts<MonthlyQuota>
) {
  const queryParams = typeof params === 'string' ? { month: params } : params;
  return useQuery<MonthlyQuota, ApiError>({
    queryKey: queryKeys.quota.self(queryParams),
    queryFn: () => quotaApi.self(queryParams),
    ...options
  });
}

export function useQuotaRisks(month?: string, options?: QueryOpts<QuotaRisk[]>) {
  return useQuery<QuotaRisk[], ApiError>({
    queryKey: queryKeys.quota.risks(month),
    queryFn: async () => unwrap(await quotaApi.risks(month)),
    ...options
  });
}

export function useUpsertQuotaPolicy(
  options?: UseMutationOptions<QuotaPolicy, ApiError, UpsertQuotaPolicyRequest>
) {
  const qc = useQueryClient();
  return useMutation<QuotaPolicy, ApiError, UpsertQuotaPolicyRequest>({
    mutationFn: (body) => quotaApi.upsertPolicy(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: ['quota'] });
      qc.invalidateQueries({ queryKey: queryKeys.users });
      qc.invalidateQueries({ queryKey: queryKeys.identityGovernance.members });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useResetQuotaUsage(
  options?: UseMutationOptions<MonthlyQuota, ApiError, QuotaUsageResetRequest>
) {
  const qc = useQueryClient();
  return useMutation<MonthlyQuota, ApiError, QuotaUsageResetRequest>({
    mutationFn: (body) => quotaApi.resetUsage(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: ['quota'] });
      qc.invalidateQueries({ queryKey: ['usage'] });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useRecordQuotaAction(
  options?: UseMutationOptions<{ status: string }, ApiError, QuotaActionRequest>
) {
  const qc = useQueryClient();
  return useMutation<{ status: string }, ApiError, QuotaActionRequest>({
    mutationFn: (body) => quotaApi.recordAction(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: ['quota'] });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Observability ----

type ObservabilitySummaryPayload = Partial<
  Omit<ObservabilitySummary, 'capacity' | 'healthScore' | 'prometheus'>
> & {
  capacity?: Partial<ObservabilitySummary['capacity']>;
  healthScore?: Partial<ObservabilitySummary['healthScore']>;
  prometheus?: Partial<ObservabilitySummary['prometheus']>;
};

const defaultObservabilityHealthScore = {
  score: 0,
  label: 'unknown',
  tone: 'orange',
  reasons: [],
  source: 'missing'
} satisfies ObservabilitySummary['healthScore'];

const defaultObservabilityCapacity = {
  activeUsers: 0,
  totalInstances: 0,
  runningInstances: 0,
  queuedInstances: 0,
  unhealthyInstances: 0,
  containerCount: 0,
  nodeCount: 0,
  onlineNodeCount: 0,
  runningCapacity: 0,
  remainingRunningCapacity: 0,
  runningPercent: 0,
  cpuUnitsRunning: 0,
  cpuUnitsRequested: 0,
  cpuUnitsTotal: 0,
  cpuUnitsRemaining: 0,
  memoryMbRunning: 0,
  memoryMbRequested: 0,
  memoryMbTotal: 0,
  memoryMbRemaining: 0,
  diskGbRequested: 0,
  estimatedAdditionalSmallInstances: 0,
  source: ''
} satisfies ObservabilitySummary['capacity'];

const defaultPrometheusIntegration = {
  metricsEnabled: false,
  alertingMode: '',
  prometheusBaseUrl: '',
  alertmanagerBaseUrl: '',
  metricsScrapePath: '',
  runtimeProvider: '',
  runtimeClusterName: '',
  runtimeNamespace: '',
  dataSource: '',
  metricNames: []
} satisfies ObservabilitySummary['prometheus'];

function normalizeObservabilitySummary(
  scope: ObservabilityScope,
  raw: ObservabilitySummaryPayload
): ObservabilitySummary {
  const capacity = raw.capacity ?? {};
  const healthScore = raw.healthScore ?? {};
  const prometheus = raw.prometheus ?? {};

  return {
    ...raw,
    scope: raw.scope ?? scope,
    generatedAt: raw.generatedAt ?? '',
    healthScore: {
      ...defaultObservabilityHealthScore,
      ...healthScore,
      reasons: healthScore.reasons ?? []
    },
    lifecycleSteps: raw.lifecycleSteps ?? [],
    prometheus: {
      ...defaultPrometheusIntegration,
      ...prometheus,
      metricNames: prometheus.metricNames ?? []
    },
    capacity: {
      ...defaultObservabilityCapacity,
      ...capacity
    },
    resourceWatermarks: raw.resourceWatermarks ?? [],
    profiles: raw.profiles ?? [],
    topTenants: raw.topTenants ?? [],
    topUsers: raw.topUsers ?? [],
    topInstances: raw.topInstances ?? [],
    hostMetrics: raw.hostMetrics ?? [],
    containerMetrics: raw.containerMetrics ?? [],
    trends: raw.trends ?? [],
    queue: raw.queue ?? [],
    alerts: raw.alerts ?? [],
    riskTodos: raw.riskTodos ?? [],
    governanceRecommendations: raw.governanceRecommendations ?? [],
    notificationChannels: raw.notificationChannels ?? [],
    notificationChannelTypes: raw.notificationChannelTypes ?? []
  };
}

export function useObservabilitySummary(
  scope: ObservabilityScope,
  options?: QueryOpts<ObservabilitySummary>
) {
  return useQuery<ObservabilitySummary, ApiError>({
    queryKey: queryKeys.observability.summary(scope),
    queryFn: async () =>
      normalizeObservabilitySummary(
        scope,
        scope === 'platform'
          ? await observabilityApi.platformSummary()
          : await observabilityApi.tenantSummary()
      ),
    staleTime: 15_000,
    retry: false,
    ...options
  });
}

export function useRecordObservabilityAlertAction(
  scope: ObservabilityScope,
  options?: UseMutationOptions<
    { status: string },
    ApiError,
    { alertKey: string; body: ObservabilityAlertActionRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    { status: string },
    ApiError,
    { alertKey: string; body: ObservabilityAlertActionRequest }
  >({
    mutationFn: ({ alertKey, body }) =>
      scope === 'platform'
        ? observabilityApi.recordPlatformAlertAction(alertKey, body)
        : observabilityApi.recordTenantAlertAction(alertKey, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.observability.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useUpsertObservabilityChannel(
  scope: ObservabilityScope,
  options?: UseMutationOptions<
    ObservabilitySummary['notificationChannels'][number],
    ApiError,
    { type: NotificationChannelType['type']; body: UpsertNotificationChannelRequest }
  >
) {
  const qc = useQueryClient();
  return useMutation<
    ObservabilitySummary['notificationChannels'][number],
    ApiError,
    { type: NotificationChannelType['type']; body: UpsertNotificationChannelRequest }
  >({
    mutationFn: ({ type, body }) =>
      scope === 'platform'
        ? observabilityApi.upsertPlatformNotificationChannel(type, body)
        : observabilityApi.upsertTenantNotificationChannel(type, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.observability.all });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useOpsInstancesRuntime(
  scope: ObservabilityScope,
  options?: QueryOpts<OpsInstancesRuntimePage>
) {
  return useQuery<OpsInstancesRuntimePage, ApiError>({
    queryKey: queryKeys.ops.instancesRuntime(scope),
    queryFn: () => opsApi.instancesRuntime(scope),
    staleTime: 15_000,
    ...options
  });
}

export function useOpsCapacityScheduling(
  scope: ObservabilityScope,
  options?: QueryOpts<OpsCapacitySchedulingPage>
) {
  return useQuery<OpsCapacitySchedulingPage, ApiError>({
    queryKey: queryKeys.ops.capacityScheduling(scope),
    queryFn: () => opsApi.capacityScheduling(scope),
    staleTime: 15_000,
    ...options
  });
}

export function useOpsObservabilityAlerts(
  scope: ObservabilityScope,
  options?: QueryOpts<OpsObservabilityAlertsPage>
) {
  return useQuery<OpsObservabilityAlertsPage, ApiError>({
    queryKey: queryKeys.ops.observabilityAlerts(scope),
    queryFn: () => opsApi.observabilityAlerts(scope),
    staleTime: 15_000,
    ...options
  });
}

export function useOpsRuntimeEvents(
  scope: ObservabilityScope,
  options?: QueryOpts<OpsRuntimeEventsPage>
) {
  return useQuery<OpsRuntimeEventsPage, ApiError>({
    queryKey: queryKeys.ops.runtimeEvents(scope),
    queryFn: () => opsApi.runtimeEvents(scope),
    staleTime: 15_000,
    ...options
  });
}

export function useRecordOpsCapacityAction(
  scope: ObservabilityScope,
  options?: UseMutationOptions<OpsActionResult, ApiError, OpsActionRequest>
) {
  const qc = useQueryClient();
  return useMutation<OpsActionResult, ApiError, OpsActionRequest>({
    mutationFn: (body) => opsApi.recordCapacityAction(scope, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.ops.all });
      qc.invalidateQueries({ queryKey: queryKeys.observability.all });
      qc.invalidateQueries({
        queryKey: scope === 'platform' ? queryKeys.audit.center : queryKeys.audit.tenant
      });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useRecordOpsRuntimeEventAction(
  scope: ObservabilityScope,
  options?: UseMutationOptions<OpsActionResult, ApiError, OpsActionRequest>
) {
  const qc = useQueryClient();
  return useMutation<OpsActionResult, ApiError, OpsActionRequest>({
    mutationFn: (body) => opsApi.recordRuntimeEventAction(scope, body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.ops.all });
      qc.invalidateQueries({ queryKey: queryKeys.observability.all });
      qc.invalidateQueries({
        queryKey: scope === 'platform' ? queryKeys.audit.center : queryKeys.audit.tenant
      });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

// ---- Audit ----

export function useCenterAudit(options?: QueryOpts<AuditEntry[]>, params?: AuditQueryParams) {
  return useQuery<AuditEntry[], ApiError>({
    queryKey: queryKeys.audit.centerList(params),
    queryFn: async () => unwrap(await auditApi.center(params)),
    ...options
  });
}

export function useTenantAudit(options?: QueryOpts<AuditEntry[]>, params?: AuditQueryParams) {
  return useQuery<AuditEntry[], ApiError>({
    queryKey: queryKeys.audit.tenantList(params),
    queryFn: async () => unwrap(await auditApi.tenant(params)),
    ...options
  });
}

// ---- WebSearch gateway ----

export function useWebSearchPolicy(options?: QueryOpts<WebSearchTenantPolicy>) {
  return useQuery<WebSearchTenantPolicy, ApiError>({
    queryKey: queryKeys.websearch.policy,
    queryFn: async () => await websearchApi.getPolicy(),
    ...options
  });
}

export function useWebSearchOverview(options?: QueryOpts<WebSearchOverview>) {
  return useQuery<WebSearchOverview, ApiError>({
    queryKey: queryKeys.websearch.overview,
    queryFn: async () => await websearchApi.getOverview(),
    ...options
  });
}

export function useUpdateWebSearchPolicy(
  options?: UseMutationOptions<WebSearchTenantPolicy, ApiError, UpdateWebSearchPolicyRequest>
) {
  const qc = useQueryClient();
  const { onSuccess, ...rest } = options ?? {};
  return useMutation<WebSearchTenantPolicy, ApiError, UpdateWebSearchPolicyRequest>({
    ...rest,
    mutationFn: async (body) => await websearchApi.updatePolicy(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.websearch.policy });
      qc.invalidateQueries({ queryKey: queryKeys.audit.tenant });
      onSuccess?.(...args);
    }
  });
}

export function useWebSearchAudit(options?: QueryOpts<AuditEntry[]>) {
  return useQuery<AuditEntry[], ApiError>({
    queryKey: queryKeys.audit.tenantList({ action: 'websearch' }),
    queryFn: async () => {
      const rows = unwrap(await auditApi.tenant({ limit: 50 }));
      return rows.filter((entry) => entry.action.startsWith('websearch.'));
    },
    ...options
  });
}

export function useSandboxFleet(scope: ObservabilityScope, options?: QueryOpts<SandboxFleetPage>) {
  return useQuery<SandboxFleetPage, ApiError>({
    queryKey: queryKeys.sandbox.fleet(scope),
    queryFn: () => sandboxApi.list(scope),
    staleTime: 15_000,
    ...options
  });
}

export function useSandboxDetail(
  scope: ObservabilityScope,
  sandboxId: string,
  options?: QueryOpts<SandboxDetail>
) {
  return useQuery<SandboxDetail, ApiError>({
    queryKey: queryKeys.sandbox.detail(scope, sandboxId),
    queryFn: () => sandboxApi.get(scope, sandboxId),
    enabled: Boolean(sandboxId),
    staleTime: 15_000,
    ...options
  });
}

export function useSandboxDiagnose(scope: ObservabilityScope) {
  const qc = useQueryClient();
  return useMutation<SandboxDiagnosticBundle, ApiError, string>({
    mutationFn: (sandboxId) => sandboxApi.diagnose(scope, sandboxId),
    onSuccess: (_data, sandboxId) => {
      void qc.invalidateQueries({ queryKey: queryKeys.sandbox.detail(scope, sandboxId) });
    }
  });
}

export function useSandboxRepairPreview(scope: ObservabilityScope) {
  return useMutation<SandboxRepairPreview, ApiError, string>({
    mutationFn: (sandboxId) => sandboxApi.previewRepair(scope, sandboxId)
  });
}

export function useSandboxFleetDryRun(scope: ObservabilityScope) {
  return useMutation<SandboxFleetOperationPlan, ApiError, void>({
    mutationFn: () => sandboxApi.fleetDryRun(scope)
  });
}

export function useWorkspaceSandboxStatus(options?: QueryOpts<WorkspaceSandboxStatus>) {
  return useQuery<WorkspaceSandboxStatus, ApiError>({
    queryKey: queryKeys.sandbox.workspaceStatus,
    queryFn: () => sandboxApi.workspaceStatus(),
    staleTime: 15_000,
    ...options
  });
}

export function useAsrSettings(options?: QueryOpts<AsrSettings>) {
  return useQuery<AsrSettings, ApiError>({
    queryKey: queryKeys.asrSettings,
    queryFn: () => asrSettingsApi.get(),
    ...options
  });
}

export function useUpdateAsrSettings(
  options?: UseMutationOptions<AsrSettings, ApiError, UpdateAsrSettingsRequest>
) {
  const qc = useQueryClient();
  return useMutation<AsrSettings, ApiError, UpdateAsrSettingsRequest>({
    mutationFn: (body) => asrSettingsApi.update(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.asrSettings });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}
