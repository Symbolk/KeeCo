/**
 * Typed endpoint functions — one per backend route (see
 * backend/internal/platform/httpserver/router.go). Grouped by domain so the
 * TanStack Query hooks (H2) read as a flat resource table.
 */
import {
  apiBaseUrl,
  apiRemove,
  apiQuery,
  apiUpdate,
  apiCommand,
  apiUpsert,
  apiRequest,
  apiResponse,
  apiErrorFromResponse
} from './client';
import { createClientIdempotencyKey } from './idempotency';
import { ApiError } from './errors';
import type { ClientApp } from './clientApp';
import type {
  MemoryGraphResponse,
  MemoryImportRequest,
  MemoryImportResponse,
  MemoryItem,
  MemoryItemFilters,
  MemoryItemsResponse,
  MemoryPluginDirectoryResponse,
  MemoryPluginFileEntry,
  MemoryPluginFileResponse,
  MemoryPluginHealth,
  MemoryPluginPushResponse,
  MemoryPluginSearchRequest,
  MemoryPluginSearchResponse,
  MemoryPluginSessionsResponse
} from './memoryWorkbenchTypes';
import type {
  AgentLaunchResult,
  ActivateLoginRequest,
  APIKeyGovernanceView,
  AaaSAvailableGrant,
  AaaSAgentGrant,
  AaaSReleaseProjection,
  CreateAgentGrantRequest,
  UpdateAgentGrantRequest,
  UpgradeAgentGrantRequest,
  InstallSandboxAgentPackageRequest,
  InstallSandboxAgentPackageResult,
  AaasAgentRequestView,
  AaasAgentView,
  AuthorizedModel,
  AuthorizedModelAuthoringView,
  AuthorizedModelRevisionView,
  AuditEntry,
  AuditQueryParams,
  ChangePasswordRequest,
  ChangePasswordResponse,
  CatalogView,
  ModelSpecView,
  CreateCatalogRequest,
  CreateGatewayAPIKeyRequest,
  CreateGatewayAPIKeyResponse,
  CreateGlobalTagRequest,
  CreateTenantAPIKeyRequest,
  CreateGrantRequest,
  CreateAaasAgentRequest,
  CreateProviderRequest,
  DiscoverProviderModelsRequest,
  DiscoverProviderModelsResponse,
  CreateTenantRequest,
  CreateUserRequest,
  CreateUserResponse,
  DefaultInitialPasswordStatus,
  DingTalkAuthConfigResponse,
  DingTalkCallbackRequest,
  AppNotificationView,
  AppNotificationsResponse,
  EnterpriseAuthProvider,
  EnterpriseAuthSettings,
  ExchangeRate,
  ExternalIdentityListResponse,
  FeishuAuthConfigResponse,
  FeishuCallbackRequest,
  EmailOTPSendRequest,
  EmailOTPVerifyRequest,
  EmailOTPVerifyResponse,
  CreateLoginHostRequest,
  HostOAuthProvider,
  HostOAuthSettings,
  LoginHost,
  PublicLoginConfig,
  UpdateHostOAuthRequest,
  UpdateLoginHostRequest,
  UpdateRuntimeModelPreferenceRequest,
  UpsertModelSpecRequest,
  PlatformEnterpriseOAuthSettings,
  UpdatePlatformEnterpriseOAuthRequest,
  ForgotPasswordRequest,
  ForgotPasswordResponse,
  GlobalTagStatus,
  GlobalTagView,
  GlobalTagType,
  GrantView,
  GatewayAPIKeyPurpose,
  GatewayAPIKeyView,
  BillingCalibration,
  ImportProviderBillRequest,
  ListResponse,
  LoginEventDTO,
  LoginEventQuery,
  LoginRequest,
  LoginResponse,
  ModelProtocol,
  MemberDeliveryResponse,
  SetDefaultInitialPasswordRequest,
  MemberDeactivationImpact,
  MemberImportRequest,
  MemberImportResult,
  MembersGovernanceView,
  MeResponse,
  MonthlyQuota,
  ObservabilityAlertActionRequest,
  NotificationChannelType,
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
  DecideWorkflowHumanTaskRequest,
  SignalWorkflowExecutionRequest,
  AnswerWorkflowQuestionRequest,
  TriggerWorkflowExecutionRequest,
  TriggerAgentExecutionRequest,
  WorkflowExecutionObservationView,
  WorkflowExecutionResultView,
  WorkflowExecutionView,
  UnknownWorkflowEffectResolutionCandidate,
  ResolveUnknownWorkflowEffectRequest,
  WorkflowEffectResolutionView,
  AgentExecutionObservationView,
  AgentExecutionResultView,
  AgentExecutionView,
  ExecutionPluginCatalogView,
  ReviseExecutionPluginsRequest,
  CollaborationRuntimePluginsView,
  ReviseCollaborationPluginsRequest,
  ReviseCollaborationPluginsResult,
  CollaborationStateView,
  CollaborationSummaryView,
  CollaborationView,
  MatterView,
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
  CollaboratorView,
  CollaborationThreadView,
  CollaborationMessageView,
  CollaborationEventView,
  CollaborationMemoryDocumentView,
  CollaborationMemoryView,
  UpdateCollaborationMemoryRequest,
  SelfCoreMemoryView,
  SelfCoreMemoryUserView,
  UpdateSelfCoreMemoryRequest,
  CollaborationUsageView,
  CollaborationRunView,
  CollaborationRunActivityHistoryPageView,
  WorkflowHumanTaskView,
  WorkflowWaitSubscriptionView,
  AgentConversation,
  AgentConversationDetail,
  AgentMessage,
  AgentRuntimeConfig,
  CreateAgentConversationRequest,
  CreateAgentMessageRequest,
  UpdateAgentConversationRequest,
  QuotaActionRequest,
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
  ProviderBill,
  ProviderRouteMutationRequest,
  ProviderRouteView,
  ProviderProtocolCheckEvidence,
  ProviderProtocolCheckResult,
  ProviderView,
  ProviderKind,
  ProtocolSpecView,
  ProtocolRouteGraph,
  ProtocolRouteGraphVerifyResult,
  SelfMaasCatalogView,
  SelfMaasProviderView,
  SetAgentFavoriteRequest,
  SetAgentFavoriteResult,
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
  TenantQuota,
  TenantSkillView,
  CreateTenantSkillRequest,
  CreateTenantSkillRevisionRequest,
  RevokeTenantSkillRevisionRequest,
  SkillAssetMetadataView,
  OpenSkillMarketView,
  SearchSkillImportsRequest,
  SkillImportListingView,
  SkillImportPreviewView,
  SkillImportRequest,
  SkillImportResultView,
  TenantSkillRevisionRevocationView,
  TenantSkillRevisionView,
  UpdateCatalogRequest,
  UpdateGlobalTagRequest,
  UpdateEnterpriseAuthSettingsRequest,
  UpdateTenantRequest,
  UpdateTenantGovernanceConfigRequest,
  UpdateProviderRequest,
  UpdateTenantQuotaRequest,
  GatewaySecurityPolicyView,
  GatewayLLMContextPage,
  GatewayLLMContextQuery,
  UpdateGatewaySecurityPolicyRequest,
  UpsertServiceAccountRequest,
  UpsertNotificationChannelRequest,
  UpsertQuotaPolicyRequest,
  UpdateUserRolesRequest,
  UpdateUserRolesResponse,
  GatewayRequestTrace,
  GatewayRequestTraceList,
  GatewayRequestTraceQuery,
  GatewayRequestTraceStatistics,
  UsageExportDetail,
  UsageExportJob,
  UsageQueryParams,
  UsageRecalculationJob,
  UsageStatisticsMeta,
  SyncExchangeRateRequest,
  UsageSummary,
  UserDTO,
  UserSecurityResult,
  WebSearchACLPolicy,
  WebSearchOverview,
  WebSearchTenantPolicy,
  UpdateWebSearchPolicyRequest
} from './types';

function asQuery(params?: object) {
  return params as Record<string, string | number | boolean | undefined | null> | undefined;
}

function asTableQuery<T extends TableQueryParams>(params?: T) {
  if (!params) return undefined;
  const { page, pageSize, ...filters } = params;
  return asQuery({
    ...filters,
    limit: pageSize,
    offset: pageSize && page ? (page - 1) * pageSize : undefined
  });
}

// ---- Auth ----

export const authApi = {
  getLoginConfig: () =>
    apiQuery<PublicLoginConfig>('/api/public/v1/login-config', { unauthenticated: true }),
  login: (body: LoginRequest) =>
    apiCommand<LoginResponse>('/api/v1/auth/login', body, { unauthenticated: true }),
  activate: (body: ActivateLoginRequest) =>
    apiCommand<LoginResponse>('/api/v1/auth/active', body, { unauthenticated: true }),
  sendEmailOTP: (body: EmailOTPSendRequest) =>
    apiCommand<void>('/api/center/v1/auth/email-otp/send', body, { unauthenticated: true }),
  verifyEmailOTP: (body: EmailOTPVerifyRequest) =>
    apiCommand<EmailOTPVerifyResponse>('/api/center/v1/auth/email-otp/verify', body, {
      unauthenticated: true
    }),
  dingtalkConfig: () =>
    apiQuery<DingTalkAuthConfigResponse>('/api/center/v1/auth/dingtalk/config', {
      unauthenticated: true
    }),
  dingtalkAuthorizeUrl: (state: string) =>
    `${apiBaseUrl()}/api/center/v1/auth/dingtalk/authorize?state=${encodeURIComponent(state)}`,
  dingtalkCallback: (body: DingTalkCallbackRequest) =>
    apiCommand<LoginResponse>('/api/center/v1/auth/dingtalk/callback', body, {
      unauthenticated: true
    }),
  feishuConfig: () =>
    apiQuery<FeishuAuthConfigResponse>('/api/center/v1/auth/feishu/config', {
      unauthenticated: true
    }),
  feishuAuthorizeUrl: (state: string) =>
    `${apiBaseUrl()}/api/center/v1/auth/feishu/authorize?state=${encodeURIComponent(state)}`,
  feishuCallback: (body: FeishuCallbackRequest) =>
    apiCommand<LoginResponse>('/api/center/v1/auth/feishu/callback', body, {
      unauthenticated: true
    }),
  wecomAuthorizeUrl: (state: string) =>
    `${apiBaseUrl()}/api/center/v1/auth/wecom/authorize?state=${encodeURIComponent(state)}`,
  wecomCallback: (body: FeishuCallbackRequest) =>
    apiCommand<LoginResponse>('/api/center/v1/auth/wecom/callback', body, {
      unauthenticated: true
    }),
  listMyExternalIdentities: () =>
    apiQuery<ExternalIdentityListResponse>('/api/self/v1/external-identities'),
  unbindMyExternalIdentity: (provider: string) =>
    apiRemove<void>('/api/self/v1/external-identities/delete', { query: { provider: provider } }),
  listMemberExternalIdentities: (userId: string) =>
    apiQuery<ExternalIdentityListResponse>('/api/v1/users/external-identities', {
      query: { id: userId }
    }),
  unbindMemberExternalIdentity: (userId: string, provider: string) =>
    apiRemove<void>('/api/v1/users/external-identities/delete', {
      query: { id: userId, provider: provider }
    }),
  forgotPassword: (body: ForgotPasswordRequest) =>
    apiCommand<ForgotPasswordResponse>('/api/center/v1/auth/forgot-password', body, {
      unauthenticated: true
    }),
  changePassword: (body: ChangePasswordRequest) =>
    apiCommand<ChangePasswordResponse>('/api/center/v1/auth/change-password', body),
  /** Logout: backend clears the HttpOnly session cookie. Best-effort. */
  logout: () => apiCommand<void>('/api/center/v1/auth/logout', undefined),
  /** `tolerate401` keeps an expired token alive long enough for the app to react. */
  meCenter: (options?: { tolerate401?: boolean; clientApp?: ClientApp }) =>
    apiQuery<MeResponse>('/api/center/v1/me', options),
  /** Session identity used by login processing and bootstrap. */
  me: (options?: { tolerate401?: boolean; clientApp?: ClientApp }) => authApi.meCenter(options),
  meTenant: () => apiQuery<MeResponse>('/api/v1/me'),
  selfProfile: () => apiQuery<MeResponse>('/api/self/v1/profile')
};

export const loginHostsApi = {
  list: () => apiQuery<{ items: LoginHost[] }>('/api/center/v1/settings/login-hosts'),
  get: (hostId: string) =>
    apiQuery<LoginHost>('/api/center/v1/settings/login-hosts/detail', {
      query: { hostId: hostId }
    }),
  create: (body: CreateLoginHostRequest) =>
    apiCommand<LoginHost>('/api/center/v1/settings/login-hosts', body),
  update: (hostId: string, body: UpdateLoginHostRequest) =>
    apiUpdate<LoginHost>('/api/center/v1/settings/login-hosts/update', body, {
      query: { hostId: hostId }
    }),
  getOAuth: (hostId: string, provider: HostOAuthProvider) =>
    apiQuery<HostOAuthSettings>('/api/center/v1/settings/login-hosts/oauth/detail', {
      query: { hostId: hostId, provider: provider }
    }),
  updateOAuth: (hostId: string, provider: HostOAuthProvider, body: UpdateHostOAuthRequest) =>
    apiUpdate<HostOAuthSettings>('/api/center/v1/settings/login-hosts/oauth/update', body, {
      query: { hostId: hostId, provider: provider }
    }),
  /** Shareable Feishu AppLink that opens this host's bot conversation. */
  feishuBotLink: () =>
    apiQuery<{ appId: string; botOpenId: string; link: string }>(
      '/api/center/v1/integrations/feishu/bot-link'
    )
};

export const channelBindingsApi = {
  /** Issue a single-use, ten-minute binding code for channel-only providers. */
  issue: (provider: 'wechat' | 'telegram') =>
    apiCommand<{ provider: string; code: string; expiresInSeconds: number }>(
      '/api/self/v1/channel-bindings/issue',
      { provider }
    )
};

// ---- AaaS self-service ----

export const agentCenterApi = {
  listReleaseCatalog: (params?: { search?: string }) =>
    apiQuery<ListResponse<AaaSReleaseProjection>>('/api/v1/agent-center/releases', {
      query: asQuery(params)
    }),
  listTenantGrants: (params?: { search?: string }) =>
    apiQuery<ListResponse<AaaSAvailableGrant>>('/api/v1/agent-center/grants', {
      query: asQuery(params)
    }),
  listSelfGrants: (params?: { search?: string }) =>
    apiQuery<ListResponse<AaaSAvailableGrant>>('/api/self/v1/agent-center/grants', {
      query: asQuery(params)
    }),
  createGrant: (releaseId: string, body: CreateAgentGrantRequest) =>
    apiCommand<AaaSAgentGrant>('/api/v1/agent-center/releases/grants', body, {
      query: { releaseId: releaseId }
    }),
  updateGrant: (grantId: string, body: UpdateAgentGrantRequest) =>
    apiUpdate<AaaSAgentGrant>('/api/v1/agent-center/grants/update', body, {
      query: { grantId: grantId }
    }),
  upgradeGrant: (grantId: string, body: UpgradeAgentGrantRequest) =>
    apiCommand<AaaSAgentGrant>('/api/v1/agent-center/grants/upgrade', body, {
      query: { grantId: grantId }
    }),
  installSandboxPackage: (packageKey: string, body: InstallSandboxAgentPackageRequest) =>
    apiCommand<{ data: InstallSandboxAgentPackageResult }>(
      '/api/v1/agent-center/sandbox-packages/install',
      body,
      { query: { packageKey: packageKey } }
    ),
  /** @deprecated Use listTenantGrants. */
  listTenantInstallations: (params?: { search?: string }) =>
    apiQuery<ListResponse<AaaSAvailableGrant>>('/api/v1/agent-center/grants', {
      query: asQuery(params)
    }),
  /** @deprecated Use listSelfGrants. */
  listEmployeeInstallations: (params?: { search?: string }) =>
    apiQuery<ListResponse<AaaSAvailableGrant>>('/api/self/v1/agent-center/grants', {
      query: asQuery(params)
    }),
  /** @deprecated Use createGrant. */
  installRelease: (releaseId: string, body: CreateAgentGrantRequest) =>
    apiCommand<AaaSAgentGrant>('/api/v1/agent-center/releases/grants', body, {
      query: { releaseId: releaseId }
    }),
  /** @deprecated Use updateGrant. */
  updateInstallation: (grantId: string, body: UpdateAgentGrantRequest) =>
    apiUpdate<AaaSAgentGrant>('/api/v1/agent-center/grants/update', body, {
      query: { grantId: grantId }
    }),
  listSelfAgents: (params?: { search?: string }) =>
    apiQuery<ListResponse<AaasAgentView>>('/api/self/v1/agent-center/agents', {
      query: asQuery(params)
    }),
  listMineAgents: (params?: { search?: string }) =>
    apiQuery<ListResponse<AaasAgentView>>('/api/self/v1/agent-center/agents/mine', {
      query: asQuery(params)
    }),
  listDiscoverAgents: (params?: { search?: string }) =>
    apiQuery<ListResponse<AaasAgentView>>('/api/self/v1/agent-center/agents/discover', {
      query: asQuery(params)
    }),
  launch: (id: string) =>
    apiCommand<AgentLaunchResult>('/api/self/v1/agent-center/agents/launch', undefined, {
      query: { id: id }
    }),
  setFavorite: (id: string, body: SetAgentFavoriteRequest) =>
    apiUpdate<SetAgentFavoriteResult>('/api/self/v1/agent-center/agents/favorite/update', body, {
      query: { id: id }
    }),
  listTenantAgents: (params?: { search?: string }) =>
    apiQuery<ListResponse<TenantAgentAdminView>>('/api/v1/agent-center/agents', {
      query: asQuery(params)
    })
};

export const aaasApi = {
  listAgents: (params?: { search?: string }) => agentCenterApi.listSelfAgents(params),
  listMineAgents: (params?: { search?: string }) => agentCenterApi.listMineAgents(params),
  listDiscoverAgents: (params?: { search?: string }) => agentCenterApi.listDiscoverAgents(params),
  createRequest: (body: CreateAaasAgentRequest) =>
    apiCommand<AaasAgentRequestView>('/api/self/v1/aaas/requests', body)
};

// ---- Employee notifications ----

export const notificationsApi = {
  list: (params?: { limit?: number }) =>
    apiQuery<AppNotificationsResponse>('/api/self/v1/notifications', {
      query: asQuery(params)
    }),
  markRead: (id: string) =>
    apiUpdate<AppNotificationView>('/api/self/v1/notifications/read/update', undefined, {
      query: { id: id }
    })
};

// ---- Identity: tenants (center) ----

export const tenantsApi = {
  list: (params?: TableQueryParams & { status?: string }) =>
    apiQuery<ListResponse<TenantDTO>>('/api/center/v1/tenants', { query: asQuery(params) }),
  create: (body: CreateTenantRequest) => apiCommand<TenantDTO>('/api/center/v1/tenants', body),
  update: (id: string, body: UpdateTenantRequest) =>
    apiUpdate<TenantDTO>('/api/center/v1/tenants/update', body, { query: { id: id } }),
  governanceConfig: (id: string) =>
    apiQuery<TenantGovernanceConfig>('/api/center/v1/tenants/governance-config', {
      query: { id: id }
    }),
  updateGovernanceConfig: (id: string, body: UpdateTenantGovernanceConfigRequest) =>
    apiUpdate<TenantGovernanceConfig>('/api/center/v1/tenants/governance-config/update', body, {
      query: { id: id }
    }),
  quota: (id: string) =>
    apiQuery<TenantQuota>('/api/center/v1/tenants/quota', { query: { id: id } }),
  updateQuota: (id: string, body: UpdateTenantQuotaRequest) =>
    apiUpdate<TenantQuota>('/api/center/v1/tenants/quota/update', body, { query: { id: id } }),
  suspend: (id: string, body?: SuspendTenantRequest) =>
    apiCommand<{ id: string; status: string }>('/api/center/v1/tenants/suspend', body, {
      query: { id: id }
    })
};

export const tenantSkillsApi = {
  listSkills: () => apiQuery<ListResponse<TenantSkillView>>('/api/v1/skill'),
  getSkill: (id: string) =>
    apiQuery<TenantSkillView>('/api/v1/skill/detail', {
      query: { id }
    }),
  createSkill: (body: CreateTenantSkillRequest) =>
    apiCommand<TenantSkillView>('/api/v1/skill', body),
  deleteSkill: (id: string) =>
    apiRemove<void>('/api/v1/skill/delete', {
      query: { id }
    }),
  createSkillRevision: (id: string, body: CreateTenantSkillRevisionRequest) =>
    apiCommand<TenantSkillRevisionView>('/api/v1/skill/revisions', body, {
      query: { id }
    }),
  getSkillRevision: (revisionId: string) =>
    apiQuery<TenantSkillRevisionView>('/api/v1/skill/revisions/detail', {
      query: { id: revisionId }
    }),
  revokeSkillRevision: (revisionId: string, body: RevokeTenantSkillRevisionRequest) =>
    apiCommand<TenantSkillRevisionRevocationView>('/api/v1/skill/revisions/revocations', body, {
      query: { id: revisionId }
    }),
  /**
   * Upload one content-addressed asset blob. The raw bytes are the body and
   * the media type rides on Content-Type; identical content is idempotent.
   */
  uploadSkillAsset: (content: string, mediaType: string) =>
    apiRequest<SkillAssetMetadataView>('/api/v1/skill/assets', {
      rawBody: content,
      headers: { 'Content-Type': mediaType }
    }),
  /** Read one asset blob by digest. All whitelisted skill media types are textual. */
  readSkillAsset: (digest: string) =>
    apiRequest<string>('/api/v1/skill/assets/detail', {
      method: 'GET',
      headers: { Accept: 'text/plain, application/json, text/markdown' },
      query: { digest: digest }
    }),
  searchSkillImports: (body: SearchSkillImportsRequest) =>
    apiCommand<{ data: SkillImportListingView[] }>('/api/v1/skill-imports/search', body),
  listSkillImportMarkets: () =>
    apiQuery<{ data: OpenSkillMarketView[] }>('/api/v1/skill-imports/markets'),
  previewSkillImport: (body: SkillImportRequest) =>
    apiCommand<SkillImportPreviewView>('/api/v1/skill-imports/preview', body),
  importSkill: (body: SkillImportRequest) =>
    apiCommand<SkillImportResultView>('/api/v1/skill-imports', body)
};

export const selfSkillsApi = {
  listSkills: () => apiQuery<ListResponse<TenantSkillView>>('/api/self/v1/skill'),
  getSkill: (id: string) =>
    apiQuery<TenantSkillView>('/api/self/v1/skill/detail', {
      query: { id }
    }),
  getSkillRevision: (revisionId: string) =>
    apiQuery<TenantSkillRevisionView>('/api/self/v1/skill/revisions/detail', {
      query: { id: revisionId }
    }),
  readSkillAsset: (digest: string) =>
    apiRequest<string>('/api/self/v1/skill/assets/detail', {
      method: 'GET',
      headers: { Accept: 'text/plain, application/json, text/markdown' },
      query: { digest: digest }
    })
};

// ---- Identity: users (tenant) ----

export const identityGovernanceApi = {
  members: () => apiQuery<MembersGovernanceView>('/api/v1/identity/members-governance'),
  roles: () => apiQuery<RoleGovernanceView>('/api/v1/identity/roles-governance'),
  sso: () => apiQuery<SSOGovernanceView>('/api/v1/identity/sso-governance'),
  teams: () => apiQuery<ListResponse<TeamGovernanceNode>>('/api/v1/teams'),
  createTeam: (body: TeamRequest) => apiCommand<TeamGovernanceNode>('/api/v1/teams', body),
  updateTeam: (id: string, body: TeamRequest) =>
    apiUpdate<TeamGovernanceNode>('/api/v1/teams/update', body, { query: { teamId: id } }),
  deleteTeam: (id: string) =>
    apiRemove<{ id: string; status: string }>('/api/v1/teams/delete', {
      query: { teamId: id }
    }),
  moveTeamMembers: (teamId: string, body: TeamMembersRequest) =>
    apiCommand<{ teamId: string; memberCount: number }>('/api/v1/teams/members', body, {
      query: { teamId: teamId }
    }),
  removeTeamMember: (teamId: string, userId: string) =>
    apiRemove<{ teamId: string; userId: string }>('/api/v1/teams/members/delete', {
      query: { teamId: teamId, userId: userId }
    }),
  importMembers: (body: MemberImportRequest) =>
    apiCommand<MemberImportResult>('/api/v1/users/import', body),
  memberDeactivationImpact: (id: string) =>
    apiQuery<MemberDeactivationImpact>('/api/v1/users/deactivation-impact', {
      query: { id: id }
    }),
  testSso: (provider: EnterpriseAuthProvider) =>
    apiCommand<SSOTestResult>('/api/v1/settings/enterprise-auth/test', undefined, {
      query: { provider: provider }
    }),
  syncSsoDryRun: (provider: EnterpriseAuthProvider) =>
    apiCommand<SSOSyncDryRunResult>('/api/v1/settings/enterprise-auth/sync-dry-run', undefined, {
      query: { provider: provider }
    }),
  previewOrgSync: (
    provider: 'feishu' | 'dingtalk',
    strategy: OrgSyncStrategy = 'merge',
    targetTeamId = ''
  ) =>
    apiCommand<OrgSyncResult>(
      '/api/v1/org/sync/preview',
      { strategy, confirmReplace: false, targetTeamId },
      {
        query: { provider },
        headers: { 'Idempotency-Key': createClientIdempotencyKey('org-sync-preview') }
      }
    ),
  applyOrgSync: (
    provider: 'feishu' | 'dingtalk',
    strategy: OrgSyncStrategy = 'merge',
    confirmReplace = false,
    snapshotDigest = '',
    targetTeamId = ''
  ) =>
    apiCommand<OrgSyncResult>(
      '/api/v1/org/sync/apply',
      { strategy, confirmReplace, snapshotDigest, targetTeamId },
      {
        query: { provider },
        headers: { 'Idempotency-Key': createClientIdempotencyKey('org-sync-apply') }
      }
    ),
  importOrgWorkbook: (
    file: File,
    apply: boolean,
    strategy: OrgSyncStrategy = 'merge',
    confirmReplace = false,
    externalOrgId = '',
    snapshotDigest = '',
    targetTeamId = ''
  ) => {
    const body = new FormData();
    body.append('file', file, file.name);
    body.append('strategy', strategy);
    body.append('confirmReplace', String(confirmReplace));
    body.append('externalOrgId', externalOrgId);
    body.append('snapshotDigest', snapshotDigest);
    body.append('targetTeamId', targetTeamId);
    return apiRequest<OrgSyncResult>(
      apply ? '/api/v1/org/import/apply' : '/api/v1/org/import/preview',
      {
        method: 'POST',
        rawBody: body,
        headers: { 'Idempotency-Key': createClientIdempotencyKey('org-import') }
      }
    );
  },
  rotateSsoCertificate: (provider: EnterpriseAuthProvider) =>
    apiCommand<SSOCertificateRotationResult>(
      '/api/v1/settings/enterprise-auth/rotate-certificate',
      undefined,
      { query: { provider: provider } }
    ),
  disableSso: (provider: EnterpriseAuthProvider) =>
    apiCommand<EnterpriseAuthSettings>('/api/v1/settings/enterprise-auth/disable', undefined, {
      query: { provider: provider }
    }),
  /** 下载与后端解析契约一致的 Excel 导入模板（部门/人员/角色）。 */
  downloadOrgImportTemplate: async () => {
    const response = await apiResponse('/api/v1/org/import/template', { method: 'GET' });
    if (!response.ok) throw await apiErrorFromResponse(response);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = 'org-import-template.xlsx';
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
};

export const usersApi = {
  list: (params?: TableQueryParams & { status?: string }) =>
    apiQuery<ListResponse<UserDTO>>('/api/v1/users', { query: asTableQuery(params) }),
  create: (body: CreateUserRequest) => apiCommand<CreateUserResponse>('/api/v1/users', body),
  delivery: (id: string) =>
    apiQuery<MemberDeliveryResponse>('/api/v1/users/delivery', { query: { id: id } }),
  updateRoles: (id: string, body: UpdateUserRolesRequest) =>
    apiUpdate<UpdateUserRolesResponse>('/api/v1/users/roles/update', body, {
      query: { id: id }
    }),
  suspend: (id: string) =>
    apiCommand<{ id: string; status: string }>('/api/v1/users/suspend', undefined, {
      query: { id: id }
    }),
  restore: (id: string) =>
    apiCommand<{ id: string; status: string }>('/api/v1/users/restore', undefined, {
      query: { id: id }
    }),
  resetPassword: (id: string) =>
    apiCommand<UserSecurityResult>('/api/v1/users/reset-password', undefined, {
      query: { id: id }
    }),
  clearLoginFailures: (id: string) =>
    apiCommand<{ userId: string; cleared: boolean }>(
      '/api/v1/users/clear-login-failures',
      undefined,
      { query: { id: id } }
    ),
  delete: (id: string) =>
    apiRemove<{ id: string; status: string }>('/api/v1/users/delete', { query: { id: id } })
};

export const loginEventsApi = {
  list: (params?: LoginEventQuery) =>
    apiQuery<ListResponse<LoginEventDTO>>('/api/v1/login-events', {
      query: asTableQuery(params)
    })
};

// ---- Tenant settings ----

export const enterpriseAuthApi = {
  list: () => apiQuery<ListResponse<EnterpriseAuthSettings>>('/api/v1/settings/enterprise-auth'),
  update: (provider: EnterpriseAuthProvider, body: UpdateEnterpriseAuthSettingsRequest) =>
    apiUpdate<EnterpriseAuthSettings>('/api/v1/settings/enterprise-auth/update', body, {
      query: { provider: provider }
    }),
  getPlatformFeishu: () =>
    apiQuery<PlatformEnterpriseOAuthSettings>('/api/center/v1/settings/enterprise-auth/feishu'),
  updatePlatformFeishu: (body: UpdatePlatformEnterpriseOAuthRequest) =>
    apiUpdate<PlatformEnterpriseOAuthSettings>(
      '/api/center/v1/settings/enterprise-auth/feishu/update',
      body
    ),
  listEmailDomains: () => apiQuery<{ domains: string[] }>('/api/v1/settings/email-domains'),
  replaceEmailDomains: (domains: string[]) =>
    apiUpsert<{ domains: string[] }>('/api/v1/settings/email-domains/upsert', { domains })
};

export const defaultInitialPasswordApi = {
  status: () => apiQuery<DefaultInitialPasswordStatus>('/api/v1/settings/default-initial-password'),
  set: (body: SetDefaultInitialPasswordRequest) =>
    apiUpsert<DefaultInitialPasswordStatus>(
      '/api/v1/settings/default-initial-password/upsert',
      body
    )
};

export const serviceAccountsApi = {
  governance: () => apiQuery<APIKeyGovernanceView>('/api/v1/service-accounts/governance'),
  create: (body: UpsertServiceAccountRequest) =>
    apiCommand<ServiceAccountView>('/api/v1/service-accounts', body),
  update: (id: string, body: UpsertServiceAccountRequest) =>
    apiUpdate<ServiceAccountView>('/api/v1/service-accounts/update', body, {
      query: { id: id }
    }),
  createKey: (serviceAccountId: string, body: CreateTenantAPIKeyRequest) =>
    apiCommand<TenantAPIKeyCreatedResponse>('/api/v1/service-accounts/api-keys', body, {
      query: { id: serviceAccountId }
    }),
  rotateKey: (id: string, body: RotateTenantAPIKeyRequest = {}) =>
    apiCommand<TenantAPIKeyCreatedResponse>('/api/v1/service-accounts/api-keys/rotate', body, {
      query: { id: id }
    }),
  revokeKey: (id: string) =>
    apiRemove<TenantAPIKeyView>('/api/v1/service-accounts/api-keys/delete', {
      query: { id: id }
    })
};

export const gatewaySecurityApi = {
  get: () => apiQuery<GatewaySecurityPolicyView>('/api/v1/gateway/security-policy'),
  update: (body: UpdateGatewaySecurityPolicyRequest) =>
    apiUpsert<GatewaySecurityPolicyView>('/api/v1/gateway/security-policy/upsert', body)
};

// ---- Modelhub: providers ----

export const providersApi = {
  list: (params?: TableQueryParams & { kind?: ProviderKind; status?: string }) =>
    apiQuery<ListResponse<ProviderView>>('/api/v1/model-providers', {
      query: asQuery(params)
    }),
  create: (body: CreateProviderRequest) =>
    apiCommand<ProviderView>('/api/v1/model-providers', body),
  discoverModels: (body: DiscoverProviderModelsRequest) =>
    apiCommand<DiscoverProviderModelsResponse>('/api/v1/model-providers/discover-models', body),
  checkModels: (id: string) =>
    apiCommand<DiscoverProviderModelsResponse>('/api/v1/model-providers/models/check', undefined, {
      query: { id: id }
    }),
  listProtocolChecks: (id: string, limit = 50) =>
    apiQuery<ListResponse<ProviderProtocolCheckEvidence>>(
      '/api/v1/model-providers/protocol-checks',
      { query: { limit, id: id } }
    ),
  checkProtocol: (id: string, protocol: ModelProtocol) =>
    apiCommand<ProviderProtocolCheckResult>('/api/v1/model-providers/protocols/check', undefined, {
      query: { id: id, protocol: protocol }
    }),
  update: (id: string, body: UpdateProviderRequest) =>
    apiUpdate<ProviderView>('/api/v1/model-providers/update', body, { query: { id: id } }),
  delete: (id: string) =>
    apiRemove<{ id: string; status: string }>('/api/v1/model-providers/delete', {
      query: { id: id }
    })
};

// ---- Modelhub: catalog ----

export const modelAssetsApi = {
  listModels: () => apiQuery<ListResponse<ModelSpecView>>('/api/v1/model-specs'),
  listProtocols: () => apiQuery<ListResponse<ProtocolSpecView>>('/api/v1/protocol-specs')
};

export const platformModelSpecsApi = {
  list: () => apiQuery<ListResponse<ModelSpecView>>('/api/center/v1/model-specs'),
  create: (body: UpsertModelSpecRequest) =>
    apiCommand<ModelSpecView>('/api/center/v1/model-specs', body),
  update: (id: string, body: UpsertModelSpecRequest) => {
    const query = platformModelSpecQuery(id);
    return apiUpdate<ModelSpecView>('/api/center/v1/model-specs/update', body, { query });
  },
  delete: (id: string) => {
    const query = platformModelSpecQuery(id);
    return apiRemove<{ id: string; status: string }>('/api/center/v1/model-specs/delete', {
      query
    });
  }
};

function platformModelSpecQuery(id: string): { vendor: string; model: string } {
  const separator = id.indexOf('/');
  if (separator <= 0 || separator === id.length - 1 || id.indexOf('/', separator + 1) !== -1) {
    throw new Error('Model spec ID must use vendor/model format.');
  }
  const vendor = id.slice(0, separator);
  const model = id.slice(separator + 1);
  return { vendor, model };
}

export const catalogApi = {
  list: (
    params?: TableQueryParams & { providerId?: string; status?: string; modelSource?: string }
  ) => apiQuery<ListResponse<CatalogView>>('/api/v1/models', { query: asQuery(params) }),
  create: (body: CreateCatalogRequest) => apiCommand<CatalogView>('/api/v1/models', body),
  update: (id: string, body: UpdateCatalogRequest) =>
    apiUpdate<CatalogView>('/api/v1/models/update', body, { query: { id: id } }),
  listRoutes: (id: string) =>
    apiQuery<ListResponse<ProviderRouteView>>('/api/v1/models/routes', {
      query: { id: id }
    }),
  createRoute: (id: string, body: ProviderRouteMutationRequest) =>
    apiCommand<ProviderRouteView>('/api/v1/models/routes', body, { query: { id: id } }),
  updateRoute: (routeId: string, body: ProviderRouteMutationRequest) =>
    apiUpdate<ProviderRouteView>('/api/v1/model-routes/update', body, {
      query: { routeId: routeId }
    }),
  deleteRoute: (routeId: string) =>
    apiRemove<void>('/api/v1/model-routes/delete', { query: { routeId: routeId } }),
  delete: (id: string) =>
    apiRemove<{ id: string; status: string }>('/api/v1/models/delete', {
      query: { id: id }
    }),
  getProtocolRouteGraph: (id: string) =>
    apiQuery<ProtocolRouteGraph>('/api/v1/models/protocol-route-graph', {
      query: { id: id }
    }),
  putProtocolRouteGraph: (id: string, body: ProtocolRouteGraph) =>
    apiUpsert<ProtocolRouteGraph>('/api/v1/models/protocol-route-graph/upsert', body, {
      query: { id: id }
    }),
  verifyProtocolRouteGraph: (id: string, body?: ProtocolRouteGraph) =>
    apiCommand<ProtocolRouteGraphVerifyResult>('/api/v1/models/protocol-route-graph/verify', body, {
      query: { id: id }
    })
};

// ---- Global tags ----

export const tagsApi = {
  list: (params?: TableQueryParams & { type?: GlobalTagType; status?: GlobalTagStatus }) =>
    apiCommand<ListResponse<GlobalTagView>>('/api/v1/tags/list', undefined, {
      query: asQuery(params)
    }),
  create: (body: CreateGlobalTagRequest) => apiCommand<GlobalTagView>('/api/v1/tags', body),
  update: (id: string, body: UpdateGlobalTagRequest) =>
    apiUpdate<GlobalTagView>('/api/v1/tags/update', body, { query: { id: id } }),
  delete: (id: string) =>
    apiRemove<{ id: string; status: string }>('/api/v1/tags/delete', { query: { id: id } })
};

// ---- Modelhub: grants ----

export const grantsApi = {
  list: () => apiQuery<ListResponse<GrantView>>('/api/v1/model-grants'),
  create: (body: CreateGrantRequest) => apiCommand<GrantView>('/api/v1/model-grants', body),
  delete: (id: string) =>
    apiRemove<{ id: string; status: string }>('/api/v1/model-grants/delete', {
      query: { id: id }
    })
};

// ---- Modelhub: self authorized models ----

export const selfModelsApi = {
  list: () => apiQuery<ListResponse<AuthorizedModel>>('/api/self/v1/models'),
  listExecution: async () => {
    try {
      return await apiQuery<ListResponse<AuthorizedModel>>('/api/self/v1/models', {
        query: { view: 'execution' }
      });
    } catch (error) {
      // Allow the frontend to roll out before the API without hiding auth,
      // connectivity or other validation failures behind another request.
      if (
        error instanceof ApiError &&
        error.status === 400 &&
        (error.body as { code?: string } | undefined)?.code === 'model_list_view_invalid'
      ) {
        return apiQuery<ListResponse<AuthorizedModel>>('/api/self/v1/models');
      }
      throw error;
    }
  },
  /** Agent/Workflow studio picker: include authorized shared execution models. */
  listAuthoring: async () => {
    const response = await apiQuery<
      ListResponse<
        Omit<AuthorizedModelAuthoringView, 'modelCatalogId' | 'providerName'> & {
          id?: string;
          modelCatalogId?: string;
          providerName?: string;
        }
      >
    >('/api/self/v1/models', {
      query: { view: 'execution' }
    });
    return {
      ...response,
      data: response.data.flatMap((model) => {
        const modelCatalogId = model.modelCatalogId || model.id;
        return modelCatalogId
          ? [{ ...model, modelCatalogId, providerName: model.providerName ?? '' }]
          : [];
      })
    } satisfies ListResponse<AuthorizedModelAuthoringView>;
  },
  get: (modelId: string) =>
    apiQuery<AuthorizedModel>('/api/self/v1/models/detail', { query: { modelId: modelId } }),
  listRevisions: (modelId: string) =>
    apiQuery<ListResponse<AuthorizedModelRevisionView>>('/api/self/v1/models/revisions', {
      query: { modelId: modelId }
    }),
  capturePublicationRevision: (modelCatalogId: string) =>
    apiCommand<{
      modelId: string;
      catalogId: string;
      ingressProtocol: string;
      revisionDigest: string;
      routeRevisionDigest: string;
      policyDigest: string;
    }>(`/api/v1/models/${encodeURIComponent(modelCatalogId)}/publication-revisions`, {}),
  getProtocolRouteGraph: (modelId: string) =>
    apiQuery<ProtocolRouteGraph>('/api/self/v1/models/protocol-route-graph', {
      query: { modelId: modelId }
    })
};

export const selfMaasProvidersApi = {
  list: () => apiQuery<ListResponse<SelfMaasProviderView>>('/api/self/v1/maas/providers'),
  discoverModels: (providerId: string) =>
    apiCommand<DiscoverProviderModelsResponse>('/api/self/v1/maas/providers/discover-models', {
      providerId
    }),
  create: (body: CreateProviderRequest) =>
    apiCommand<SelfMaasProviderView>('/api/self/v1/maas/providers', body),
  update: (id: string, body: UpdateProviderRequest) =>
    apiUpdate<SelfMaasProviderView>('/api/self/v1/maas/providers/update', body, {
      query: { id: id }
    }),
  delete: (id: string) =>
    apiRemove<{ id: string; status: string }>('/api/self/v1/maas/providers/delete', {
      query: { id: id }
    })
};

export const selfMaasModelAssetsApi = {
  listModels: () => apiQuery<ListResponse<ModelSpecView>>('/api/self/v1/maas/model-specs'),
  listProtocols: () => apiQuery<ListResponse<ProtocolSpecView>>('/api/self/v1/maas/protocol-specs')
};

export const selfMaasCatalogApi = {
  list: () => apiQuery<ListResponse<SelfMaasCatalogView>>('/api/self/v1/maas/models'),
  create: (body: CreateCatalogRequest) =>
    apiCommand<SelfMaasCatalogView>('/api/self/v1/maas/models', body),
  update: (id: string, body: UpdateCatalogRequest) =>
    apiUpdate<SelfMaasCatalogView>('/api/self/v1/maas/models/update', body, { query: { id: id } }),
  delete: (id: string) =>
    apiRemove<{ id: string; status: string }>('/api/self/v1/maas/models/delete', {
      query: { id: id }
    })
};

// ---- MaaS gateway API keys ----

export const gatewayAPIKeysApi = {
  list: (purpose?: GatewayAPIKeyPurpose) =>
    apiQuery<ListResponse<GatewayAPIKeyView>>('/api/self/v1/gateway/api-keys', {
      query: asQuery({ purpose })
    }),
  create: (body: CreateGatewayAPIKeyRequest) =>
    apiCommand<CreateGatewayAPIKeyResponse>('/api/self/v1/gateway/api-keys', body),
  delete: (id: string) =>
    apiRemove<GatewayAPIKeyView>('/api/self/v1/gateway/api-keys/delete', { query: { id: id } }),
  revoke: (id: string) =>
    apiRemove<GatewayAPIKeyView>('/api/self/v1/gateway/api-keys/delete', { query: { id: id } })
};

// ---- Agent conversations ----

export const agentApi = {
  runtimeConfig: (params?: { id?: string }) =>
    apiQuery<AgentRuntimeConfig>('/api/self/v1/agent/runtime-config', {
      query: asQuery(params)
    }),
  listConversations: (params?: { agentId?: string; search?: string; limit?: number }) =>
    apiCommand<ListResponse<AgentConversation>>(
      '/api/self/v1/agent/conversations/list',
      undefined,
      {
        query: asQuery(params)
      }
    ),
  createConversation: (body: CreateAgentConversationRequest) =>
    apiCommand<AgentConversationDetail>('/api/self/v1/agent/conversations', body),
  getConversation: (id: string, params?: { agentId?: string }) =>
    apiQuery<AgentConversationDetail>('/api/self/v1/agent/conversations/detail', {
      query: { ...asQuery(params), id: id }
    }),
  updateConversation: (
    id: string,
    body: UpdateAgentConversationRequest,
    params?: { agentId?: string }
  ) =>
    apiUpdate<AgentConversation>('/api/self/v1/agent/conversations/update', body, {
      query: { ...asQuery(params), id: id }
    }),
  createMessage: (id: string, body: CreateAgentMessageRequest) =>
    apiCommand<AgentMessage>('/api/self/v1/agent/conversations/messages', body, {
      query: { id: id }
    }),
  deleteConversation: (id: string, params?: { agentId?: string }) =>
    apiRemove<{ id: string; status: string }>('/api/self/v1/agent/conversations/delete', {
      query: { ...asQuery(params), id: id }
    })
};

export const runtimeModelPreferenceApi = {
  update: (body: UpdateRuntimeModelPreferenceRequest) =>
    apiUpdate<RuntimeModelPreferenceView>('/api/self/v1/runtime/model-preference/update', body)
};

export const collaborationDefaultsApi = {
  get: () => apiQuery<CollaborationDefaultsView>('/api/self/v1/collaboration-defaults'),
  update: (body: CollaborationDefaultsView) =>
    apiUpdate<CollaborationDefaultsView>('/api/self/v1/collaboration-defaults/update', body)
};

export const collaborationPluginCatalogApi = {
  get: () => apiQuery<CollaborationPluginCatalogView>('/api/runtime/v1/collaboration-plugins')
};

// ---- Usage ----

export const usageApi = {
  platformStatistics: (params?: UsageQueryParams) =>
    apiQuery<UsageSummary>('/api/center/v1/usage/statistics', { query: asQuery(params) }),
  tenantStatistics: (params?: UsageQueryParams) =>
    apiQuery<UsageSummary>('/api/v1/usage/statistics', { query: asQuery(params) }),
  selfStatistics: (params?: UsageQueryParams) =>
    apiQuery<UsageSummary>('/api/self/v1/usage/statistics', { query: asQuery(params) }),
  health: (params?: UsageQueryParams) =>
    apiQuery<UsageStatisticsMeta>('/api/v1/usage/health', { query: asQuery(params) }),
  recalculate: (body: { from: string; to: string; modelCatalogIds?: string[] }) =>
    apiCommand<UsageRecalculationJob>('/api/v1/usage/recalculations', body),
  createExport: (body: { scope?: string; filters?: Record<string, unknown> }) =>
    apiCommand<UsageExportJob>('/api/v1/usage/exports', body),
  exportDetail: (id: string) =>
    apiQuery<UsageExportDetail>('/api/v1/usage/exports/detail', { query: { id: id } }),
  requestTraces: (params?: GatewayRequestTraceQuery) =>
    apiQuery<GatewayRequestTraceList>('/api/v1/usage/request-traces', {
      query: asQuery(params)
    }),
  requestTraceStatistics: (params?: GatewayRequestTraceQuery) =>
    apiQuery<GatewayRequestTraceStatistics>('/api/v1/usage/request-traces/statistics', {
      query: asQuery(params)
    }),
  requestTrace: (id: string) =>
    apiQuery<GatewayRequestTrace>('/api/v1/usage/request-traces/detail', {
      query: { requestId: id }
    }),
  selfRequestTrace: (id: string) =>
    apiQuery<GatewayRequestTrace>('/api/self/v1/usage/request-traces/detail', {
      query: { requestId: id }
    }),
  llmContext: (id: string, params?: GatewayLLMContextQuery) =>
    apiQuery<GatewayLLMContextPage>('/api/v1/usage/request-traces/llm-context', {
      query: { ...asQuery(params), requestId: id }
    })
};

// ---- Billing ----

export const billingApi = {
  providerBills: (month?: string) =>
    apiQuery<ListResponse<ProviderBill>>('/api/v1/billing/provider-bills', {
      query: asQuery({ month })
    }),
  importProviderBill: (body: ImportProviderBillRequest) =>
    apiCommand<ProviderBill>('/api/v1/billing/provider-bills', body),
  calibrations: (month?: string) =>
    apiQuery<ListResponse<BillingCalibration>>('/api/v1/billing/calibrations', {
      query: asQuery({ month })
    }),
  exchangeRates: (limit?: number) =>
    apiQuery<ListResponse<ExchangeRate>>('/api/v1/billing/exchange-rates', {
      query: asQuery({ limit })
    }),
  syncExchangeRate: (body?: SyncExchangeRateRequest) =>
    apiCommand<ExchangeRate>('/api/v1/billing/exchange-rates/sync', body ?? {})
};

// ---- Quota ----

export const quotaApi = {
  tenant: () => apiQuery<TenantQuota>('/api/v1/quota'),
  update: (body: UpdateTenantQuotaRequest) => apiUpdate<TenantQuota>('/api/v1/quota/update', body),
  self: (params?: UsageQueryParams) =>
    apiQuery<MonthlyQuota>('/api/self/v1/quota', { query: asQuery(params) }),
  risks: (month?: string) =>
    apiQuery<ListResponse<QuotaRisk>>('/api/v1/quota/risks', {
      query: asQuery({ month })
    }),
  upsertPolicy: (body: UpsertQuotaPolicyRequest) =>
    apiUpsert<QuotaPolicy>('/api/v1/quota/policies/upsert', body),
  resetUsage: (body: QuotaUsageResetRequest) =>
    apiCommand<MonthlyQuota>('/api/v1/quota/usage/reset', body),
  recordAction: (body: QuotaActionRequest) =>
    apiCommand<{ status: string }>('/api/v1/quota/actions', body)
};

// ---- Observability ----

export const observabilityApi = {
  platformSummary: () => apiQuery<ObservabilitySummary>('/api/center/v1/observability/summary'),
  tenantSummary: () => apiQuery<ObservabilitySummary>('/api/v1/observability/summary'),
  recordPlatformAlertAction: (alertKey: string, body: ObservabilityAlertActionRequest) =>
    apiCommand<{ status: string }>('/api/center/v1/observability/alerts/actions', body, {
      query: { alertKey: alertKey }
    }),
  recordTenantAlertAction: (alertKey: string, body: ObservabilityAlertActionRequest) =>
    apiCommand<{ status: string }>('/api/v1/observability/alerts/actions', body, {
      query: { alertKey: alertKey }
    }),
  upsertPlatformNotificationChannel: (
    type: NotificationChannelType['type'],
    body: UpsertNotificationChannelRequest
  ) =>
    apiUpsert<ObservabilitySummary['notificationChannels'][number]>(
      '/api/center/v1/observability/notification-channels/upsert',
      body,
      { query: { type: type } }
    ),
  upsertTenantNotificationChannel: (
    type: NotificationChannelType['type'],
    body: UpsertNotificationChannelRequest
  ) =>
    apiUpsert<ObservabilitySummary['notificationChannels'][number]>(
      '/api/v1/observability/notification-channels/upsert',
      body,
      { query: { type: type } }
    )
};

function opsBase(scope: 'platform' | 'tenant') {
  return scope === 'platform' ? '/api/center/v1/ops' : '/api/v1/ops';
}

export const opsApi = {
  instancesRuntime: (scope: 'platform' | 'tenant') =>
    apiQuery<OpsInstancesRuntimePage>(`${opsBase(scope)}/instances-runtime`),
  capacityScheduling: (scope: 'platform' | 'tenant') =>
    apiQuery<OpsCapacitySchedulingPage>(`${opsBase(scope)}/capacity-scheduling`),
  observabilityAlerts: (scope: 'platform' | 'tenant') =>
    apiQuery<OpsObservabilityAlertsPage>(`${opsBase(scope)}/observability-alerts`),
  runtimeEvents: (scope: 'platform' | 'tenant') =>
    apiQuery<OpsRuntimeEventsPage>(`${opsBase(scope)}/runtime-events`),
  recordCapacityAction: (scope: 'platform' | 'tenant', body: OpsActionRequest) =>
    apiCommand<OpsActionResult>(`${opsBase(scope)}/capacity-scheduling/actions`, body),
  recordRuntimeEventAction: (scope: 'platform' | 'tenant', body: OpsActionRequest) =>
    apiCommand<OpsActionResult>(`${opsBase(scope)}/runtime-events/actions`, body)
};

function sandboxBase(scope: 'platform' | 'tenant') {
  return scope === 'platform' ? '/api/center/v1' : '/api/v1';
}

export const sandboxApi = {
  list: (scope: 'platform' | 'tenant', params?: { cursor?: string; limit?: number }) =>
    apiQuery<SandboxFleetPage>(`${sandboxBase(scope)}/sandboxes`, {
      query: asQuery(params)
    }),
  get: (scope: 'platform' | 'tenant', sandboxId: string) =>
    apiQuery<SandboxDetail>(`${sandboxBase(scope)}/sandboxes/detail`, { query: { sandboxId } }),
  diagnose: (scope: 'platform' | 'tenant', sandboxId: string) =>
    apiCommand<SandboxDiagnosticBundle>(`${sandboxBase(scope)}/sandboxes/diagnose`, undefined, {
      query: { sandboxId }
    }),
  previewRepair: (scope: 'platform' | 'tenant', sandboxId: string, scopeName?: string) =>
    apiCommand<SandboxRepairPreview>(`${sandboxBase(scope)}/sandboxes/repair/preview`, undefined, {
      query: { ...asQuery(scopeName ? { scope: scopeName } : undefined), sandboxId }
    }),
  fleetDryRun: (scope: 'platform' | 'tenant', params?: { limit?: number }) =>
    apiCommand<SandboxFleetOperationPlan>(
      `${sandboxBase(scope)}/sandboxes/fleet/dry-run`,
      undefined,
      {
        query: asQuery(params)
      }
    ),
  workspaceStatus: () => apiQuery<WorkspaceSandboxStatus>('/api/self/v1/workspace/sandbox')
};

export const runtimeExecutionsApi = {
  list: (params?: { runtimeRevisionId?: string; status?: string; limit?: number }) =>
    apiQuery<{ items: WorkflowExecutionView[] }>('/api/runtime/v1/executions', {
      query: asQuery(params)
    }),
  getObservation: (executionId: string) =>
    apiQuery<WorkflowExecutionObservationView>('/api/runtime/v1/executions/observation', {
      query: { executionID: executionId }
    }),
  get: (executionId: string) =>
    apiQuery<WorkflowExecutionView>('/api/runtime/v1/executions/detail', {
      query: { executionID: executionId }
    }),
  getResult: (executionId: string) =>
    apiQuery<WorkflowExecutionResultView>('/api/runtime/v1/executions/result', {
      query: { executionID: executionId }
    }),
  cancel: (executionId: string, expectedVersion: number) =>
    apiCommand<WorkflowExecutionView>(
      '/api/runtime/v1/executions/cancel',
      { expectedVersion },
      { query: { executionID: executionId } }
    ),
  getUnknownEffectResolutionCandidate: (executionId: string, effectId: string) =>
    apiQuery<UnknownWorkflowEffectResolutionCandidate>(
      '/api/runtime/v1/executions/effects/resolve',
      { query: { executionID: executionId, effectID: effectId } }
    ),
  resolveUnknownEffect: (executionId: string, body: ResolveUnknownWorkflowEffectRequest) =>
    apiCommand<WorkflowEffectResolutionView>('/api/runtime/v1/executions/effects/resolve', body, {
      query: { executionID: executionId }
    }),
  signal: (executionId: string, body: SignalWorkflowExecutionRequest) =>
    apiCommand<WorkflowWaitSubscriptionView>('/api/runtime/v1/executions/signals', body, {
      query: { executionID: executionId }
    }),
  answerQuestion: (executionId: string, body: AnswerWorkflowQuestionRequest) =>
    apiCommand<WorkflowWaitSubscriptionView>('/api/runtime/v1/executions/question-answer', body, {
      query: { executionID: executionId }
    }),
  decideHumanTask: (humanTaskId: string, body: DecideWorkflowHumanTaskRequest) =>
    apiCommand<WorkflowHumanTaskView>('/api/runtime/v1/human-tasks/decisions', body, {
      query: { humanTaskID: humanTaskId }
    }),
  trigger: (body: TriggerWorkflowExecutionRequest) =>
    apiCommand<WorkflowExecutionView>('/api/runtime/v1/executions', body)
};

export const agentExecutionsApi = {
  trigger: (body: TriggerAgentExecutionRequest) =>
    apiCommand<AgentExecutionView>('/api/runtime/v1/agent-executions', body),
  get: (executionId: string) =>
    apiQuery<AgentExecutionView>('/api/runtime/v1/agent-executions/detail', {
      query: { executionID: executionId }
    }),
  getObservation: (executionId: string) =>
    apiQuery<AgentExecutionObservationView>('/api/runtime/v1/agent-executions/observation', {
      query: { executionID: executionId }
    }),
  getPlugins: (executionId: string) =>
    apiQuery<ExecutionPluginCatalogView>('/api/runtime/v1/agent-executions/plugins', {
      query: { executionID: executionId }
    }),
  revisePlugins: (body: ReviseExecutionPluginsRequest) =>
    apiCommand<ExecutionPluginCatalogView>(
      '/api/runtime/v1/agent-executions/plugins/revisions',
      body
    ),
  getResult: (executionId: string) =>
    apiQuery<AgentExecutionResultView>('/api/runtime/v1/agent-executions/result', {
      query: { executionID: executionId }
    }),
  cancel: (executionId: string, expectedVersion: number) =>
    apiCommand<AgentExecutionView>(
      '/api/runtime/v1/agent-executions/cancel',
      { expectedVersion },
      { query: { executionID: executionId } }
    )
};

export const collaborationRunsApi = {
  list: (limit = 20, agentId?: string, page?: { afterUpdatedAt?: string; afterId?: string }) =>
    apiQuery<ListResponse<CollaborationSummaryView>>('/api/self/v1/collaboration-runs', {
      query: {
        limit,
        agentId,
        afterUpdatedAt: page?.afterUpdatedAt,
        afterId: page?.afterId
      }
    }),
  delete: (collaborationId: string) =>
    apiRemove<{ collaborationId: string; status: 'deleted' }>(
      '/api/self/v1/collaboration-runs/delete',
      { query: { collaborationId } }
    ),
  state: (
    collaborationId: string,
    page?: { createdAt: string; runId: string; limit?: number },
    options?: Pick<RequestInit, 'signal'>
  ) =>
    apiQuery<CollaborationStateView>('/api/self/v1/collaboration-state', {
      signal: options?.signal,
      query: {
        collaborationId,
        beforeCreatedAt: page?.createdAt,
        beforeRunId: page?.runId,
        limit: page?.limit
      }
    }),
  run: (collaborationId: string, runId: string) =>
    apiQuery<CollaborationRunView>('/api/self/v1/collaboration-run', {
      query: { collaborationId: collaborationId, runId: runId }
    }),
  plugins: (collaborationId: string, runId: string) =>
    apiQuery<CollaborationRuntimePluginsView>('/api/self/v1/collaboration-runs/plugins', {
      query: { collaborationId, runId }
    }),
  revisePlugins: (body: ReviseCollaborationPluginsRequest) =>
    apiCommand<ReviseCollaborationPluginsResult>(
      '/api/self/v1/collaboration-runs/plugins/revisions',
      body
    ),
  activities: (
    collaborationId: string,
    runId: string,
    options: { before?: number; beforeActivityId?: string; limit?: number } = {}
  ) =>
    apiQuery<CollaborationRunActivityHistoryPageView>('/api/self/v1/collaboration-activities', {
      query: {
        collaborationId: collaborationId,
        runId: runId,
        before: options.before,
        beforeActivityId: options.beforeActivityId,
        limit: options.limit ?? 50
      }
    }),
  usage: (collaborationId: string) =>
    apiQuery<CollaborationUsageView>('/api/self/v1/collaboration-usage', {
      query: { collaborationId: collaborationId }
    })
};

export const collaborationsApi = {
  rename: (input: {
    collaborationId: string;
    name: string;
    expectedVersion: number;
    expectedName?: string;
  }) =>
    apiCommand<{ collaboration: CollaborationView; event: CollaborationEventView }>(
      '/api/self/v1/collaborations/rename',
      input
    ),
  list: (limit = 50) =>
    apiQuery<ListResponse<CollaborationView>>('/api/self/v1/collaborations', { query: { limit } }),
  get: (collaborationId: string) =>
    apiQuery<CollaborationView>('/api/self/v1/collaboration', { query: { collaborationId } }),
  create: (input: {
    name: string;
    kind?: CollaborationView['kind'];
    purpose?: CollaborationView['purpose'];
  }) =>
    apiCommand<{
      collaboration: CollaborationView;
      owner: CollaboratorView;
      mainThread: CollaborationThreadView;
    }>('/api/self/v1/collaborations', input),
  collaborators: (collaborationId: string) =>
    apiQuery<ListResponse<CollaboratorView>>('/api/self/v1/collaborators', {
      query: { collaborationId }
    }),
  addCollaborator: (input: {
    collaborationId: string;
    principalType: CollaboratorView['principal']['type'];
    principalId: string;
    role: CollaboratorView['role'];
    scope: CollaboratorView['scope'];
    scopeId?: string;
    reason?: string;
  }) =>
    apiCommand<{ collaborator: CollaboratorView; event: CollaborationEventView }>(
      '/api/self/v1/collaborators',
      input
    ),
  joinCollaborator: (input: { collaborationId: string }) =>
    apiCommand<{ collaborator: CollaboratorView; event: CollaborationEventView }>(
      '/api/self/v1/collaborators/join',
      input
    ),
  removeCollaborator: (input: {
    collaborationId: string;
    principalType: 'human' | 'agent';
    principalId: string;
  }) =>
    apiCommand<{ collaborator: CollaboratorView; event: CollaborationEventView }>(
      '/api/self/v1/collaborators/remove',
      input
    ),
  threads: (collaborationId: string) =>
    apiQuery<ListResponse<CollaborationThreadView>>('/api/self/v1/collaboration-threads', {
      query: { collaborationId }
    }),
  messages: (collaborationId: string, threadId: string, afterSequence = 0) =>
    apiQuery<ListResponse<CollaborationMessageView>>('/api/self/v1/collaboration-messages', {
      query: { collaborationId, threadId, afterSequence }
    }),
  events: (collaborationId: string, afterSequence = 0) =>
    apiQuery<ListResponse<CollaborationEventView>>('/api/self/v1/collaboration-events', {
      query: { collaborationId, afterSequence }
    }),
  memory: (collaborationId: string) =>
    apiQuery<CollaborationMemoryView>('/api/self/v1/collaboration-memory', {
      query: { collaborationId }
    }),
  updateMemory: (input: UpdateCollaborationMemoryRequest) =>
    apiCommand<CollaborationMemoryDocumentView>('/api/self/v1/collaboration-memory/update', input)
};

export const mattersApi = {
  openCollaboration: (matterId: string) =>
    apiCommand<import('./types').MatterCollaborationEntryView>(
      '/api/self/v1/matter/collaboration',
      {
        matterId
      }
    ),
  capture: (input: import('./types').CaptureMatterRequest) =>
    apiCommand<import('./types').CapturedMatter>('/api/self/v1/matters/capture', input),
  memory: (matterId: string) =>
    apiQuery<MatterMemoryView>('/api/self/v1/matter-memory', { query: { matterId } }),
  updateMemory: (input: UpdateMatterMemoryRequest) =>
    apiCommand<MatterMemoryView>('/api/self/v1/matter-memory/update', input),
  complete: (input: CompleteMatterRequest) =>
    apiCommand<MatterView>('/api/self/v1/matter/complete', input),
  events: (matterId: string, after = 0) =>
    apiQuery<ListResponse<MatterEventView>>('/api/self/v1/matter-events', {
      query: { matterId, after, limit: 100 }
    }),
  list: (params: import('./types').MatterListParams | number = 50) =>
    apiQuery<import('./types').MatterListResponse>('/api/self/v1/matters', {
      query: typeof params === 'number' ? { limit: params } : { limit: 50, ...params }
    }),
  get: (matterId: string) => apiQuery<MatterView>('/api/self/v1/matter', { query: { matterId } }),
  stats: () => apiQuery<import('./types').MatterStatsView>('/api/self/v1/matter-stats'),
  updateWorkspace: (input: import('./types').UpdateMatterWorkspaceRequest) =>
    apiCommand<import('./types').MatterWorkspaceUpdateResponse>(
      '/api/self/v1/matter-workspace/update',
      input
    ),
  documents: (matterId: string) =>
    apiQuery<import('./types').MatterDocumentsResponse>('/api/self/v1/matter-documents', {
      query: { matterId }
    }),
  create: (input: CreateMatterRequest) => apiCommand<MatterView>('/api/self/v1/matters', input),
  update: (input: UpdateMatterRequest) =>
    apiUpdate<MatterView>('/api/self/v1/matter/update', input),
  members: (matterId: string) =>
    apiQuery<ListResponse<MatterMemberView>>('/api/self/v1/matter-members', {
      query: { matterId }
    }),
  addMember: (input: {
    matterId: string;
    principalId: string;
    role: Exclude<MatterMemberView['role'], 'owner'>;
  }) => apiCommand<MatterMemberView>('/api/self/v1/matter-members', input),
  removeMember: (input: { matterId: string; principalId: string }) =>
    apiCommand<MatterMemberView>('/api/self/v1/matter-members/remove', input),
  collaborationContext: (collaborationId: string) =>
    apiQuery<CollaborationMatterContextView>('/api/self/v1/collaboration-matter-context', {
      query: { collaborationId }
    }),
  bindCollaboration: (input: { collaborationId: string; matterId: string }) =>
    apiCommand<CollaborationMatterBindingView>('/api/self/v1/collaboration-matter-bindings', input),
  facts: (matterId: string, effectiveOnly = false) =>
    apiQuery<ListResponse<import('./types').MatterFactView>>('/api/self/v1/matter-facts', {
      query: { matterId, effective: effectiveOnly ? 'true' : 'false' }
    }),
  recordFact: (input: {
    matterId: string;
    kind: import('./types').MatterFactView['kind'];
    key: string;
    summary: string;
    sourceRef: string;
    value?: unknown;
    occurredAt?: string;
    confirm?: boolean;
    supersedes?: string;
  }) =>
    apiCommand<ListResponse<import('./types').MatterFactView>>('/api/self/v1/matter-facts', input),
  observeEvidence: (input: {
    matterId: string;
    sourceRef: string;
    affectedKeys: string[];
    occurredAt?: string;
  }) =>
    apiCommand<ListResponse<import('./types').MatterFactView>>(
      '/api/self/v1/matter-facts/evidence',
      input
    ),
  relate: (input: {
    fromMatterId: string;
    toMatterId: string;
    kind: import('./types').MatterRelationView['kind'];
    sourceRef: string;
  }) => apiCommand<import('./types').MatterRelationView>('/api/self/v1/matter-relations', input),
  impact: (matterId: string, affectedKeys: string[] = []) =>
    apiQuery<ListResponse<import('./types').MatterImpactView>>('/api/self/v1/matter-impact', {
      query: { matterId, affectedKey: affectedKeys }
    }),
  reentry: (matterId: string) =>
    apiQuery<{
      sections: import('./types').MatterReentrySectionView[];
      cursor: import('./types').MatterReentryCursorView;
    }>('/api/self/v1/matter-reentry', { query: { matterId } }),
  markReentryViewed: (matterId: string, throughEventSequence: number) =>
    apiCommand<import('./types').MatterReentryCursorView>('/api/self/v1/matter-reentry/viewed', {
      matterId,
      throughEventSequence
    }),
  messageAssignments: (collaborationId: string) =>
    apiQuery<ListResponse<import('./types').MatterMessageAssignmentView>>(
      '/api/self/v1/matter-message-assignments',
      { query: { collaborationId } }
    ),
  assignMessages: (input: { collaborationId: string; messageIds: string[]; matterId: string }) =>
    apiCommand<ListResponse<import('./types').MatterMessageAssignmentView>>(
      '/api/self/v1/matter-message-assignments',
      input
    ),
  unbindCollaboration: (input: { collaborationId: string; matterId: string }) =>
    apiCommand<CollaborationMatterBindingView>(
      '/api/self/v1/collaboration-matter-bindings/remove',
      input
    ),
  goalBindings: (matterId: string) =>
    apiQuery<ListResponse<MatterGoalBindingView>>('/api/self/v1/matter-goal-bindings', {
      query: { matterId }
    }),
  bindGoal: (input: BindMatterGoalRequest) =>
    apiCommand<MatterGoalBindingView>('/api/self/v1/matter-goal-bindings', input),
  reviseGoalBinding: (input: ReviseMatterGoalBindingRequest) =>
    apiCommand<MatterGoalBindingView>('/api/self/v1/matter-goal-bindings/revise', input),
  cancelGoalBinding: (input: CancelMatterGoalBindingRequest) =>
    apiCommand<MatterGoalBindingView>('/api/self/v1/matter-goal-bindings/remove', input)
};

// ---- Audit ----

export const auditApi = {
  center: (params?: AuditQueryParams) =>
    apiQuery<ListResponse<AuditEntry>>('/api/center/v1/audit', { query: asQuery(params) }),
  tenant: (params?: AuditQueryParams) =>
    apiQuery<ListResponse<AuditEntry>>('/api/v1/audit', { query: asQuery(params) })
};

// ---- Authenticated user's core memory ----

export const selfCoreMemoryApi = {
  get: () => apiQuery<SelfCoreMemoryView>('/api/self/v1/core-memory'),
  update: (body: UpdateSelfCoreMemoryRequest) =>
    apiCommand<SelfCoreMemoryUserView>('/api/self/v1/core-memory/update', body)
};

export const websearchApi = {
  getPolicy: () => apiQuery<WebSearchTenantPolicy>('/api/v1/websearch/policy'),
  updatePolicy: (body: UpdateWebSearchPolicyRequest) =>
    apiUpsert<WebSearchTenantPolicy>('/api/v1/websearch/policy/upsert', body),
  getOverview: () => apiQuery<WebSearchOverview>('/api/v1/websearch/overview'),
  getACL: () => apiQuery<WebSearchACLPolicy>('/api/v1/websearch/acl'),
  updateACL: (body: WebSearchACLPolicy) =>
    apiUpsert<WebSearchACLPolicy>('/api/v1/websearch/acl/upsert', body)
};

// ---- Employee memory workbench ----

export const memoryWorkbenchApi = {
  queryItems: async (filters: MemoryItemFilters = {}): Promise<MemoryItemsResponse> => {
    const response = await apiCommand<{ data: MemoryItem[] }>(
      '/api/v1/memory-workbench/items/list',
      filters
    );
    return { items: response.data };
  },
  getItem: async (id: string): Promise<MemoryItem> => {
    const response = await apiQuery<{ data: MemoryItem }>('/api/v1/memory-workbench/items/detail', {
      query: { id }
    });
    return response.data;
  },
  importItems: async (body: MemoryImportRequest): Promise<MemoryImportResponse> => {
    const response = await apiCommand<{
      data: MemoryItem[];
      imported: number;
    }>('/api/v1/memory-workbench/import', {
      adapter: body.adapter,
      bundleName: body.bundleName,
      items: body.items.map(serializeMemoryItem)
    });
    return { imported: response.imported, items: response.data };
  },
  queryGraph: async (centerId?: string): Promise<MemoryGraphResponse> => {
    const response = await apiCommand<{
      data: {
        nodes: Array<{
          id: string;
          title: string;
          kind: MemoryGraphResponse['nodes'][number]['kind'];
        }>;
        edges: Array<{ from: string; to: string; rel: string }>;
      };
    }>('/api/v1/memory-workbench/graph', { centerId });
    return {
      nodes: response.data.nodes.map((node) => ({ ...node, label: node.title })),
      edges: response.data.edges.map((edge, index) => ({
        id: `${edge.from}:${edge.rel}:${edge.to}:${index}`,
        source: edge.from,
        target: edge.to,
        rel: edge.rel
      }))
    };
  },
  pluginHealth: () => apiCommand<MemoryPluginHealth>('/api/v1/memory-workbench/plugin/health', {}),
  pluginSessions: async (pluginId?: string): Promise<MemoryPluginSessionsResponse> => {
    const response = await apiCommand<{ data: unknown }>(
      '/api/v1/memory-workbench/plugin/sessions/list',
      { pluginId }
    );
    const data = response.data as { sessions?: MemoryPluginSessionsResponse['sessions'] };
    return { sessions: Array.isArray(response.data) ? response.data : (data.sessions ?? []) };
  },
  pluginFiles: async (pluginId?: string, uri?: string): Promise<MemoryPluginDirectoryResponse> => {
    const response = await apiCommand<{ data: unknown }>(
      '/api/v1/memory-workbench/plugin/files/list',
      { pluginId, uri }
    );
    const data = asRecord(response.data);
    const entries = Array.isArray(data.entries) ? data.entries.map(normalizePluginFileEntry) : [];
    return { uri: typeof data.uri === 'string' ? data.uri : (uri ?? ''), entries };
  },
  pluginFile: async (uri: string, pluginId?: string): Promise<MemoryPluginFileResponse> => {
    const response = await apiCommand<{ data: unknown }>(
      '/api/v1/memory-workbench/plugin/files/read',
      { pluginId, uri }
    );
    const data = asRecord(response.data);
    const raw = data.content;
    return {
      uri: typeof data.uri === 'string' ? data.uri : uri,
      content: typeof raw === 'string' ? raw : raw == null ? '' : JSON.stringify(raw, null, 2),
      raw
    };
  },
  pluginSearch: async (body: MemoryPluginSearchRequest): Promise<MemoryPluginSearchResponse> => {
    const response = await apiCommand<{ data: MemoryPluginSearchResponse }>(
      '/api/v1/memory-workbench/plugin/search',
      body
    );
    return response.data;
  },
  pluginPush: async (ids: string[], pluginId?: string): Promise<MemoryPluginPushResponse> => {
    const response = await apiCommand<{
      data: Array<{ id: string; status: string }>;
    }>('/api/v1/memory-workbench/plugin/push', { ids, pluginId });
    return {
      synced: response.data.filter((item) => item.status === 'synced').map((item) => item.id),
      failed: response.data.filter((item) => item.status !== 'synced').map((item) => item.id)
    };
  }
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizePluginFileEntry(value: unknown): MemoryPluginFileEntry {
  const entry = asRecord(value);
  const uri = typeof entry.uri === 'string' ? entry.uri : '';
  const name =
    typeof entry.name === 'string'
      ? entry.name
      : uri
        ? uri.replace(/\/$/, '').split('/').pop() || uri
        : '未命名';
  const isDirectory =
    entry.isDirectory === true ||
    entry.is_dir === true ||
    entry.type === 'directory' ||
    entry.kind === 'directory';
  return {
    ...entry,
    name,
    uri,
    isDirectory,
    size: typeof entry.size === 'number' ? entry.size : undefined,
    modifiedAt:
      typeof entry.modifiedAt === 'string'
        ? entry.modifiedAt
        : typeof entry.modified_at === 'string'
          ? entry.modified_at
          : typeof entry.mtime === 'string'
            ? entry.mtime
            : undefined,
    abstract:
      typeof entry.abstract === 'string'
        ? entry.abstract
        : typeof entry.summary === 'string'
          ? entry.summary
          : undefined
  };
}

function serializeMemoryItem(item: MemoryItem): MemoryItem {
  return {
    id: item.id,
    occurredAt: item.occurredAt,
    title: item.title,
    summary: item.summary,
    source: item.source,
    kind: item.kind,
    sessionId: item.sessionId,
    sourcePath: item.sourcePath,
    rawMarkdown: item.rawMarkdown,
    links: item.links,
    pluginStatus: item.pluginStatus,
    sourceChannel: item.sourceChannel,
    attachmentCount: item.attachmentCount,
    trajectoryCount: item.trajectoryCount
  };
}
