import { createAutomationPlugin, type AutomationHost } from '@keeco/automation';
import { NativeAutomationExecution, PgCollaborationObservations } from '@keeco/execution-plane';
import { registerCollaborationObservationRoutes } from './collaboration-observations.js';
import { registerCollaborationResourceRoutes } from './collaboration-resources.js';
import { CollaborationResourceService } from '@keeco/collaboration';
import {
  PgCollaborationResources,
  DocumentResourceSources,
  PgCollaborationResourceProjection
} from '@keeco/execution-plane';
import { createPgRateWindows } from '@keeco/quota';
import { OrgSyncService } from '@keeco/identity';
import { orgSnapshotLoader } from './org-sync-source.js';
import { PersonalSpaceCleanup } from './personal-space-cleanup.js';
import {
  SkillImportService,
  SkillPublicationService,
  PgSkillPublicationStore
} from '@keeco/skills';
import { GatewaySecurityPolicyService } from '@keeco/model-gateway';
import {
  createGovernedDispatchModelClient,
  modelPublicationResolver,
  skillPublicationResolver
} from '@keeco/execution-plane';
import {
  ModelPublicationRevisionService,
  PgModelPublicationRevisionStore
} from '@keeco/model-gateway';
import { newEntityId } from '@keeco/ids';
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Duplex } from 'node:stream';
import type { Fiber } from 'cordis';
import Fastify, { LogController } from 'fastify';
import helmet from '@fastify/helmet';
import staticFiles from '@fastify/static';
import websocket from '@fastify/websocket';
import type { AppConfig } from '@keeco/config';
import { systemStatusSchema, type SystemStatus } from '@keeco/contracts';
import {
  createPool,
  databaseStatus,
  InMemoryObjectStore,
  S3ObjectStore,
  type ObjectStore
} from '@keeco/storage';
import {
  AgentRunService,
  AnthropicMessagesModelAdapter,
  EchoModelAdapter,
  InMemoryRunStore,
  IsolatedProcessTarget,
  LocalTrustedTarget,
  OpenAIChatModelAdapter,
  PgRunStore,
  builtinTestCapabilities,
  createRunHistoryReader,
  type ModelClient
} from '@keeco/agent-runtime';
import { InMemoryImportStore, PgImportStore } from '@keeco/imports';
import {
  ChannelBindingError,
  ChannelBindingService,
  EnterpriseCodeService,
  IdentityAuthorizationService,
  AccountParticipationService,
  createTeamSpacesPlugin,
  createAccountIdentityPlugin,
  ParticipationError,
  IdentityService,
  LoginThrottle,
  PgChannelEnterpriseTenantReader,
  PgExternalIdentityBindingRepository,
  PgIdentityAuditWriter,
  PgIdentityStore,
  PgIdentityTransactor,
  PgRoleDirectoryStore,
  PgServiceAccountStore,
  ServiceAccountService,
  resolveChannelActor,
  INSTALLED_MCP_ACTION_PERMISSIONS,
  STANDARD_ACTION_PERMISSIONS
} from '@keeco/identity';
import { SecretsBox } from '@keeco/secrets';
import {
  GatewayKeyService,
  GovernedGatewayKeyService,
  GovernedGatewayKeyServiceHost,
  ModelCatalogService,
  PgGatewayApiKeyStore,
  PgGatewayKeyAuditWriter,
  PgGatewayKeyTransactor,
  PgGovernedKeyStore,
  PgModelCatalogStore,
  ProviderCredentialResolver,
  ProviderProbe,
  TenantScopeModelAccessPolicy,
  createAdHocModelCall,
  type CatalogActor,
  type ModelCatalogStore,
  type ModelPrincipal
} from '@keeco/model-gateway';
import {
  NonModelUsageMetering,
  PgUsageOutboxStore,
  PgUsageStore,
  ResilientUsageStore,
  UsageMeter,
  UsageOutboxFlusher,
  type UsagePricingResolver
} from '@keeco/usage';
import { QuotaGuard, createInMemoryRateWindows } from '@keeco/quota';
import { RedisNamespace, connectRedis, createRateLimiter } from '@keeco/redis';
import { PgSkillStore, SkillService } from '@keeco/skills';
import {
  PluginPlatformService,
  PgPluginPlatformStore,
  StandardPluginService,
  type PluginActivator,
  type StandardAuthority
} from '@keeco/plugin-platform';
import {
  InstalledMcpOwner,
  PgInstalledMcpStore,
  PgMcpIntentStore,
  type InstalledMcpPolicy
} from '@keeco/protocol-mcp';
import {
  ArtifactService,
  FsBlobStore,
  PgArtifactMetaStore,
  S3ArtifactBlobStore
} from '@keeco/artifacts';
import { HostTokenSigner, PgDocumentStore, type DocumentActor } from '@keeco/document';
import { NotificationService, PgNotificationStore } from '@keeco/notifications';
import { AsrService, PgAsrStore } from '@keeco/asr';
import {
  MemoryError,
  PgCoreMemoryAgentStore,
  PgCoreMemoryCollaborationStore,
  PgCoreMemoryIdentityStore,
  PgMemoryStoreRepository,
  createMemoryPlugin,
  loadBundledCoreMemoryGuide,
  memoryConfigSchema,
  type CoreMemoryCollaborationAccess,
  type CoreMemoryService,
  type MemoryService
} from '@keeco/memory';
import {
  ChannelError,
  ChannelHostTokenSigner,
  ChannelRateLimitError,
  ChannelRegistry,
  InboundService,
  OutboundDispatcher,
  OutboundRunCompletion,
  OutboundService,
  PgChannelCredentialsReader,
  PgOutboundStore,
  PgRunCompletionRouteStore,
  RunCompletionReconciler,
  unwiredChannelIdentities,
  type ChannelAdapter,
  type ChannelAdmissionLimiter,
  type ChannelIdentityResolver,
  type ConversationStarter,
  type FeishuBotLinkResolver,
  type OutboundCipher,
  type RunLauncher,
  type RunOutcomeReader
} from '@keeco/channels';
import { registerChannelRoutes } from './channels.js';
import { ChannelConversationStarter } from './channel-conversations.js';
import { ChannelRunLauncher } from './channel-launcher.js';
import { createFeishuChannelAdapter } from './channels-feishu.js';
import { createWecomChannelAdapter } from './channels-wecom.js';
import { createDingtalkChannelAdapter } from './channels-dingtalk.js';
import { createWechatChannelAdapter } from './channels-wechat.js';
import { createTelegramChannelAdapter } from './channels-telegram.js';
import { RedisChannelBindingCodeStore } from './channel-binding-redis.js';
import { registerChannelHostRoutes, type ChannelHostBinder } from './channel-host.js';
import { DocumentHostAttachments } from './document-attachments.js';
import { registerDocumentHostRoutes } from './document-host.js';
import { registerPluginToolRoutes } from './plugin-tools.js';
import { registerNotificationRoutes } from './notifications.js';
import { ASR_STREAM_PROTOCOL, registerAsrRoutes, registerAsrStreamRoute } from './asr.js';
import { registerMemoryRoutes } from './memory.js';
import { registerCoreMemoryRoutes } from './core-memory.js';
import { registerMatterRoutes } from './matter.js';
import { registerKnowledgeRoutes } from './knowledge.js';
import { registerMemoryWorkbenchRoutes } from './memory-workbench.js';
import { registerEnterpriseAuthRoutes } from './enterprise-auth.js';
import { registerLoginHostRoutes } from './login-hosts.js';
import { registerOAuthAuthRoutes } from './oauth-auth.js';
import { registerTenantRoutes } from './tenants.js';
import { registerSelfGatewayRoutes } from './self-gateway.js';
import { registerGatewayRoutes } from './gateway.js';
import { registerOpsRoutes } from './ops.js';
import { registerRuntimeExecRoutes } from './runtime-executions.js';
import { registerSandboxRoutes } from './sandboxes.js';
import { registerAgentConvRoutes } from './agent-conversations.js';
import { registerLongtailRoutes } from './longtail.js';
import { registerTenantMirrorRoutes } from './tenant-mirrors.js';
import { registerAdminRoutes } from './admin-surfaces.js';
import { registerEnterpriseCodeRoutes } from './enterprise-codes.js';
import { registerAccountContextRoutes } from './account-contexts.js';
import { registerTeamSpaceRoutes } from './team-spaces.js';
import { registerResidualRoutes } from './residual.js';
import { registerSkillRoutes } from './skill.js';
import { publishedAgentResolverOf } from './collaboration-agents.js';
import { registerCollaborationPluginRoutes } from './collaboration-plugins.js';
import { registerCollaborationRunPluginRoutes } from './collaboration-run-plugins.js';
import {
  OpenVikingMemoryPlugin,
  PgMemoryWorkbenchStore,
  UnavailableMemoryPlugin,
  createMemoryWorkbenchPlugin,
  memoryWorkbenchConfigSchema,
  type MemoryWorkbenchPlugin,
  type MemoryWorkbenchService
} from '@keeco/memory-workbench';
import {
  EmbeddedKnowledgeEngine,
  FakeKnowledgeEngine,
  KnowledgeService,
  PgKnowledgeRepository,
  RagflowKnowledgeEngine,
  KNOWLEDGE_PERM_CONTENT_MANAGE,
  type KnowledgeEngineAdapter
} from '@keeco/knowledge';
import { AgentAuthoringService, PgAgentPlatformStore } from '@keeco/agent-platform';
import { MatterService, PgMatterStore } from '@keeco/matter';
import {
  AgentLifecycleService,
  NativeAgentBuildService,
  AgentDebugService,
  CandidateConfigurationService,
  CandidateEvidenceService,
  AgentAdmissionService,
  type AgentAuthoringAuthorization,
  CandidatePluginResolutionService,
  ConstructionService,
  InProcessConstructionCoordinator,
  InstallationConfigurationService,
  OciStudioService,
  RuntimePackageDraftService,
  RuntimePackageImageService,
  WorkflowAuthorizationModeController,
  WorkflowAuthoringService,
  WorkflowDebugService,
  WorkflowLifecycleService
} from '@keeco/agent-platform';
import {
  CollaborationService,
  InMemoryCollaborationStore,
  CollaborationContextService,
  PgCollaborationStore,
  PgCollaborationDefaultsStore
} from '@keeco/collaboration';
import { acceptsHtml, isServicePath } from './ui.js';
import { createUpgradeBridge, registerDevUiProxy } from './devUi.js';
import { archiveDueTraces, createGatewayTraceSink } from '@keeco/traces';
import { CORDIS_VERSION, createPlatformRuntime } from './runtime.js';
import { registerAuthRoutes } from './auth.js';
import { createSessionGuard, readSessionToken } from './session-auth.js';
import { registerModelCatalogRoutes } from './model-catalog.js';
import {
  nativeRuntimeModeReadiness,
  registerRuntimeModeRoutes,
  resolveNativeRuntimeMode
} from './runtime-modes.js';
import { executableAgentIds, registerAgentCenterRoutes } from './agent-center.js';
import { registerAutomationRoutes } from './automations.js';
import { registerCollaborationDefaultsRoutes } from './collaboration-defaults.js';
import { registerUsageStatisticsRoutes } from './usage-statistics.js';
import { registerTraceRoutes } from './traces.js';
import { registerTelemetryRoutes } from './telemetry.js';
import { registerBrandingRoutes } from './branding.js';
import {
  BrandingService,
  PgBrandingAuditWriter,
  PgBrandingHostResolver,
  PgBrandingStore,
  PgBrandingTransactor
} from '@keeco/branding';
import {
  createTagsPlugin,
  PgTagStore,
  PgTagsAuditWriter,
  PgTagsTransactor,
  PgTagUsageReader,
  type TagsService
} from '@keeco/tags';
import { registerTagsRoutes } from './tags.js';
import {
  BoundCredentialCodec,
  createWebSearchPlugin,
  createWebSearchUsageAdapter,
  PgPolicyStore,
  PgWebSearchAudit,
  type WebSearchService
} from '@keeco/websearch';
import { registerWebSearchRoutes } from './websearch.js';
import {
  composeConversionPorts,
  conversionConfigSchema,
  createConversionPlugin,
  PgConversionAuditWriter,
  PgConversionStore,
  PgConversionTransactor,
  type ConversionService
} from '@keeco/conversion';
import { registerConversionRoutes } from './conversion.js';
import {
  createIdentityPermissionPort,
  registerIdentityAuthorizationRoutes
} from './identity-authorization.js';
import { registerServiceAccountRoutes } from './service-accounts.js';
import { registerStandardPluginRoutes } from './standard-plugin-import.js';
import { defineA2AProductionPlugin, defineSecretsBoxPeerCredentials } from './a2a.js';
import { registerA2APeersRoutes } from './a2a-peers.js';
import {
  MarketSourceRegistry,
  PgSourcePolicyStore,
  registerPluginMarketRoutes,
  SourcePolicyService
} from './plugin-market.js';
import { registerPluginMarketCatalog } from './plugin-market-catalog.js';
import { registerPluginMarketLifecycle } from './plugin-market-lifecycle.js';
import { registerPluginMarketOffers } from './plugin-market-offers.js';
import { createMachineCredentialAuthority } from './protocol-authentication.js';
import {
  createA2AHttpHandler,
  PgA2APeerApprovalStore,
  PgA2APeerCredentialVault,
  PgA2AProtocolStore
} from '@keeco/protocol-a2a';
import { registerGatewayAdminRoutes } from './gateway-admin.js';
import { registerPluginPlatformRoutes } from './plugin-platform.js';
import { registerArtifactRoutes } from './artifacts.js';
import { registerAgentPlatformRoutes } from './agent-platform.js';
import { registerAgentLifecycleRoutes } from './agent-lifecycle.js';
import { registerAgentDebugRoutes } from './agent-debug.js';
import { registerAgentConstructionRoutes } from './agent-construction.js';
import { registerAgentRuntimePackageRoutes } from './agent-runtime-package.js';
import { registerAgentPluginRoutes } from './agent-plugins.js';
import { StandardMcpPluginCatalog } from './standard-mcp-catalog.js';
import { FirstPartyOfficeCatalog } from './first-party-office-catalog.js';
import { registerAgentPluginResolutionRoutes } from './agent-plugin-resolutions.js';
import { registerAgentCandidateConfigurationRoutes } from './agent-candidate-configuration.js';
import { registerAgentCandidateEvidenceRoutes } from './agent-candidate-evidence.js';
import { registerAgentNativeBuildRoutes } from './agent-native-build.js';
import { registerAgentInstallationConfigurationRoutes } from './agent-installation-configuration.js';
import { registerWorkflowRoutes } from './workflows.js';
import { CordisPluginActivator, firstPartyOfficeModule } from './plugin-activator.js';
import {
  OFFICE_PACKAGE_DIGEST,
  OFFICE_PACKAGE_KEY,
  OFFICE_PACKAGE_NAMESPACE,
  OFFICE_PACKAGE_VERSION
} from './first-party-office-package.js';
import {
  createPluginTarget,
  registerOrReplaceTrustedPluginExecutor,
  registerTrustedPluginExecutor,
  unregisterTrustedPluginExecutorInstance,
  trustedPluginExecutors
} from './plugin-execution.js';
import { createMcpPluginExecutor, createMcpPluginExecutorResolver } from './mcp-invoker.js';
import { registerAgentAttachmentRoutes } from './agent-attachments.js';
import {
  createOfficePluginExecutor,
  createOfficePluginToolInvoker,
  firstPartyOfficeAuthorizer,
  officeAttachmentsFromDocumentHost
} from './office-invoker.js';
import { ComputeHost } from '@keeco/office';
import { registerRunRoutes } from './runs.js';
import {
  agentPinAuthorityOf,
  artifactsSkillAccess,
  executionBindingPlugin,
  httpExecutionPrincipal,
  modelAuthorityOf,
  outerRunPrincipalOf,
  skillAuthorityOf,
  accountAuthorityOf,
  serviceAccountLivenessAuthorityOf,
  type ExecutionBindingService
} from './execution-binding.js';
import { registerImportRoutes } from './imports.js';
import { McpInputDecisionRegistry, registerMcpAdminRoutes } from './mcp-admin.js';
import { registerCollaborationRoutes } from './collaborations.js';
import { registerCollaborationLegacyRoutes } from './collaboration-legacy.js';
import {
  CHANNEL_PROTOCOL,
  RUNTIME_PROTOCOL,
  registerCollaborationWebSockets
} from './collaboration-ws.js';

/** Status-surface label for the configured artifact byte backend. */
function artifactBackendDescription(artifacts: AppConfig['artifacts']): string {
  if (artifacts === null) return 'unconfigured';
  if (artifacts.s3 !== null) {
    return `s3 ${artifacts.s3.bucket}/${artifacts.s3.prefix} (${artifacts.s3.endpoint})`;
  }
  return artifacts.directory ?? 'unconfigured';
}

export async function buildApp(
  config: AppConfig,
  options: {
    uiDirectory?: string;
    identity?: IdentityService;
    modelClient?: ModelClient;
    pluginActivator?: PluginActivator;
    /** P15 batch 3 test seams: channel adapters (provider decoder/sender
     *  plugins are the batch-5 evaluation), identity/conversation/launcher
     *  ports (the P01/P12 gaps stay unwired in production), binder, bot-link. */
    channelAdapters?: ChannelAdapter[];
    channelIdentities?: ChannelIdentityResolver;
    channelConversations?: ConversationStarter;
    channelLauncher?: RunLauncher;
    channelAdmissionLimiter?: ChannelAdmissionLimiter | null;
    channelBinder?: ChannelHostBinder | null;
    channelBindingIssuer?: {
      issue(actor: { tenantId: string; userId: string }, provider: string): Promise<string>;
    } | null;
    channelBotLink?: FeishuBotLinkResolver | null;
  } = {}
) {
  // The process entrypoint has a ten-second final watchdog. Resource owners
  // receive a smaller shared budget so app.close() can identify the exact
  // overdue owner and fail before the process-level fence fires.
  const cleanupBudgetMs = 8_000;
  const mcpOwnerCloseTimeoutMs = 5_000;
  const uiDirectory = resolve(options.uiDirectory ?? 'dist/client');
  const hasUI = existsSync(resolve(uiDirectory, 'index.html'));
  // Single-port development: a configured upstream replaces the built bundle
  // with the live client dev server, proxied behind the gateway port.
  const devUi = config.dev?.ui ? new URL(config.dev.ui.upstream) : null;
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const runtime = await createPlatformRuntime(config.monitor.capacity);
  const monitor = runtime.monitor;
  const dbSchema = config.database?.schema ?? 'keeco';
  const pool = config.database
    ? createPool(config.database, () => {
        monitor.record({
          layer: 'L5',
          level: 'error',
          component: 'storage',
          name: 'connection.failed',
          message: 'Database connection failed; details withheld'
        });
      })
    : null;
  // Without a database the run ledger is process-local: fine for a single
  // local node, never a multi-replica source of truth (memory store contract).
  const runStore = pool ? new PgRunStore(pool) : new InMemoryRunStore();
  // Trace cold tier (追踪板块): object store per config.traces.archive.
  // RustFS/OSS when configured; without configuration archiving is disabled
  // and detail reads of ledger rows fail loudly instead of silently dropping.
  const traceObjectStore: ObjectStore = config.traces.archive
    ? new S3ObjectStore(config.traces.archive)
    : new InMemoryObjectStore();
  // Trace hot-plane writer (追踪板块): every dispatched model call upserts
  // its started/settled lifecycle into request_traces through this sink.
  const traceSink = pool ? createGatewayTraceSink(pool) : null;
  const importStore = pool ? new PgImportStore(pool) : new InMemoryImportStore();
  const collaborationStore = pool
    ? new PgCollaborationStore(pool)
    : new InMemoryCollaborationStore();
  // Identity needs durable users/sessions: with a database the PG store is the
  // authority; without one the feature stays unavailable (no in-memory login
  // pretending to be persistent). Tests may inject a service explicitly.
  // The store is hoisted (round 22): the resource-authorization plane below
  // reads users through the SAME store instance.
  const identityStore = pool ? new PgIdentityStore(pool) : null;
  const identity =
    options.identity ??
    (identityStore
      ? new IdentityService({
          store: identityStore,
          tenantId: config.runtime.tenantId,
          sessionTtlMs: config.identity.sessionTtlMs,
          rememberMeTtlMs: config.identity.rememberMeTtlMs,
          throttle: new LoginThrottle({
            maxAttempts: config.identity.maxLoginAttempts,
            lockoutMs: config.identity.lockoutMs
          }),
          legacyPasswordPepper: config.identity.legacyPasswordPepper
        })
      : null);
  const scope = { tenantId: config.runtime.tenantId, workspaceId: config.runtime.workspaceId };
  // Session enforcement for business surfaces. Active only when identity is:
  // without a database the foundation stays in its documented trusted-local
  // profile (single operator, loopback-class trust) and these routes stay open.
  const accountParticipation = pool ? new AccountParticipationService(pool) : null;
  const accountIdentityFiber = pool
    ? runtime.context.plugin(
        createAccountIdentityPlugin(pool, {
          sessionTtlMs: config.identity.sessionTtlMs,
          rememberMeTtlMs: config.identity.rememberMeTtlMs,
          throttle: new LoginThrottle({
            maxAttempts: config.identity.maxLoginAttempts,
            lockoutMs: config.identity.lockoutMs
          }),
          legacyPasswordPepper: config.identity.legacyPasswordPepper
        })
      )
    : null;
  if (accountIdentityFiber) await accountIdentityFiber;
  const accountIdentity = accountIdentityFiber ? runtime.context.accountIdentity.accounts : null;
  const teamSpaceFiber = pool ? runtime.context.plugin(createTeamSpacesPlugin(pool)) : null;
  if (teamSpaceFiber) await teamSpaceFiber;
  const teamSpaces = teamSpaceFiber ? runtime.context.teamSpaces.teams : null;
  const sessionGuard = identity
    ? createSessionGuard({
        identity,
        cookieName: config.identity.cookieName,
        ...(accountParticipation ? { participation: accountParticipation } : {}),
        ...(accountIdentity ? { accounts: accountIdentity } : {})
      })
    : null;
  /**
   * Business prefixes that require a session once identity is active. Auth,
   * login-config, health and system status stay public; the /me family does
   * its own check inside the auth routes. Boundary-matched, so `/api/v1/model`
   * covers models/providers/routes/grants without catching unrelated paths.
   */
  const PROTECTED_API_PREFIXES = [
    '/api/v1/team-spaces',
    '/api/v1/collaborations',
    '/api/v1/collaboration-defaults',
    '/api/v1/collaboration-plugins',
    '/api/v1/entry',
    '/api/v1/account',
    '/api/v1/automation-tasks',
    '/api/v1/automation-runs',
    '/api/v1/agent-executions',
    '/api/v1/runs',
    '/api/v1/runtime-modes',
    '/api/v1/imports',
    '/api/v1/tags',
    '/api/v1/websearch',
    '/api/self/v1/websearch',
    '/api/self/v1/conversion-jobs',
    '/api/v1/service-accounts',
    '/api/v1/identity',
    '/api/v1/enterprise-codes',
    '/api/v1/users',
    '/api/v1/standard-plugins',
    '/api/v1/a2a-peers',
    '/api/v1/plugin-market',
    '/api/self/v1/plugin',
    '/api/v1/settings/enterprise-auth',
    '/api/v1/skill',
    '/api/self/v1/skill',
    '/api/center/v1/settings/enterprise-auth',
    '/api/center/v1/branding',
    '/api/center/v1/settings/login-hosts',
    '/api/center/v1/auth/logout',
    '/api/center/v1/tenants',
    '/api/self/v1/gateway',
    '/api/center/v1/ops',
    '/api/v1/ops',
    '/api/center/v1/sandboxes',
    '/api/v1/sandboxes',
    '/api/self/v1/agent',
    '/api/center/v1/model-specs',
    '/api/v1/model-specs',
    '/api/v1/agent-center/grants',
    '/api/v1/models/protocol-route-graph',
    '/api/v1/org/import',
    '/api/v1/users',
    '/api/v1/teams',
    '/api/v1/quota',
    '/api/v1/billing',
    '/api/v1/audit',
    '/api/center/v1/audit',
    '/api/v1/login-events',
    '/api/v1/protocol-specs',
    '/api/v1/settings',
    '/api/v1/skill-imports',
    '/api/v1/usage',
    '/api/v1/workflow-materials',
    '/api/v1/gateway',
    '/api/v1/identity/members-governance',
    '/api/v1/identity/sso-governance',
    '/api/v1/org/sync',
    '/api/v1/agent-center',
    '/api/v1/agents/candidates',
    '/api/v1/agents/debug-runtime-revisions',
    '/api/v1/agents/debug-snapshots',
    '/api/self/v1/entry',
    '/api/self/v1/entry-capabilities',
    '/api/self/v1/entry-context',
    '/api/self/v1/aaas',
    '/api/self/v1/channel-bindings',
    '/api/self/v1/external-identities',
    '/api/self/v1/collaboration-activities',
    '/api/self/v1/collaboration-resource-history',
    '/api/self/v1/collaboration-resources',
    '/api/self/v1/collaboration-runs',
    '/api/self/v1/collaboration-usage',
    '/api/v1/collaboration-usage',
    '/api/v1/collaboration-activities',
    '/api/v1/collaboration-resources',
    '/api/v1/collaboration-resource-history',
    '/api/self/v1/collaboration-memory/update',
    '/api/self/v1/matter-impact',
    '/api/self/v1/matter-goal-bindings',
    '/api/self/v1/matter-reentry',
    '/api/self/v1/matter-message-assignments',
    '/api/self/v1/matter/update',
    '/api/self/v1/matter-relations',
    '/api/self/v1/quota',
    '/api/self/v1/workflows',
    '/api/self/v1/workspace',
    '/api/v1/observability',
    '/api/center/v1/observability',
    '/api/center/v1/auth/change-password',
    '/api/v1/auth/change-password',
    '/api/v1/models',
    '/api/v1/model-providers',
    '/api/v1/model-routes',
    '/api/v1/model-grants',
    '/api/self/v1/models',
    '/api/self/v1/maas',
    '/api/self/v1/runtime',
    '/api/self/v1/collaboration-defaults',
    '/api/self/v1/agent-center',
    '/api/runtime',
    '/api/self/v1/plugins',
    '/api/self/v1/agent-attachments',
    '/api/v1/agent-attachments',
    '/api/self/v1/notifications',
    '/api/center/v1/settings/asr',
    '/api/v1/memory',
    '/api/v1/memory-workbench',
    '/api/v1/knowledge',
    '/api/self/v1/core-memory',
    '/api/self/v1/collaboration-memory',
    '/api/self/v1/knowledge',
    '/api/self/v1/matters',
    '/api/self/v1/matter',
    '/api/self/v1/matter-stats',
    '/api/self/v1/matter-workspace',
    '/api/self/v1/matter-documents',
    '/api/self/v1/matter-memory',
    '/api/self/v1/matter-events',
    '/api/self/v1/matter-members',
    '/api/self/v1/matter-facts',
    '/api/self/v1/collaboration-matter-context',
    '/api/self/v1/collaboration-matter-bindings',
    '/api/self/v1/collaborations',
    '/api/self/v1/asr-preference',
    '/api/center/v1/integrations',
    '/api/v1/gateway-keys',
    '/api/v1/usage',
    '/api/self/v1/usage',
    '/api/center/v1/usage',
    '/api/v1/plugin-packages',
    '/api/v1/plugin-installations',
    '/api/v1/plugins',
    '/api/v1/artifacts',
    '/api/v1/agents',
    '/api/v1/workflows',
    '/api/v1/agent-installations',
    '/api/v1/build-environment',
    '/api/v1/runtime-package-images',
    '/api/v1/monitor',
    '/api/v1/mcp',
    // Prometheus query proxy (admin ops hooks poll it with the session
    // cookie; the residual 503 envelope is only reachable behind the guard).
    '/prometheus'
  ];
  /**
   * Tenant-scoped permission judgment at the resource boundary (P01 round-23
   * 收编): the directory is the sole authority (D4) — one targeted authorize()
   * per request, per route, no ambient permission set on the principal.
   * FAIL-CLOSED: when the resource authorization plane is absent (no database
   * assembly), every judgment is false — no fallback to a local role set, no
   * second authority.
   */
  const hasTenantPermission = async (
    user: { id: string; tenantId: string },
    permission: string
  ): Promise<boolean> => {
    if (!resourceAuthorization) return false;
    const decision = await resourceAuthorization.authorize({
      subjectId: user.id,
      scope: { kind: 'tenant', tenantId: user.tenantId },
      permission
    });
    return decision.allowed;
  };
  // 'model.manage' is held by exactly system_admin/tenant_admin/model_admin,
  // so the effective set is identical to the interim CATALOG_ADMIN_ROLES
  // mapping it replaced.
  const isCatalogAdmin = (user: { id: string; tenantId: string }): Promise<boolean> =>
    hasTenantPermission(user, 'model.manage');
  // A person's own Skill resources do not require a management role. Shared
  // scopes continue through directory authorization; no ambient role is added.
  const authorizeSkill = async (
    actor: { tenantId: string; userId: string },
    permission: string
  ): Promise<boolean> => {
    if (
      (permission === 'workspace.access' || permission === 'workspace.content.manage') &&
      (await accountParticipation?.ownsPersonalSpace(actor))
    )
      return true;
    return hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission);
  };
  // Provider-credential sealing (P03): the database model catalog is the model
  // authority. Without a configured master key the catalog surface and
  // database model resolution stay disabled — no silent plaintext fallback.
  const secretsBox = config.secrets
    ? new SecretsBox({
        ...(config.secrets.masterKey !== undefined ? { masterKey: config.secrets.masterKey } : {}),
        previousMasterKeys: config.secrets.previousMasterKeys,
        allowDevFallback: config.secrets.allowDevFallback
      })
    : null;
  const catalogStore = pool && secretsBox ? new PgModelCatalogStore(pool) : null;
  const catalogCredentials = secretsBox ? new ProviderCredentialResolver(secretsBox) : null;
  const modelPolicy = catalogStore ? new TenantScopeModelAccessPolicy(catalogStore) : null;
  const modelPublicationRevisions =
    pool && catalogStore && modelPolicy
      ? new ModelPublicationRevisionService(
          catalogStore,
          modelPolicy,
          new PgModelPublicationRevisionStore(pool)
        )
      : null;
  const modelCatalog =
    catalogStore && catalogCredentials && modelPolicy
      ? new ModelCatalogService(
          catalogStore,
          catalogCredentials,
          new ProviderProbe({ store: catalogStore, credentials: catalogCredentials }),
          modelPolicy
        )
      : null;
  // Gateway admin (P09): API key lifecycle and the usage ledger read model.
  // Database-backed only — without PostgreSQL these routes stay unregistered,
  // same honesty rule as the catalog surface.
  // The key store is hoisted (round 22): the execution-binding service-account
  // liveness port below reads key facts through the SAME store instance.
  const gatewayKeyStore = pool ? new PgGatewayApiKeyStore(pool) : null;
  const gatewayKeys = gatewayKeyStore ? new GatewayKeyService(gatewayKeyStore) : null;
  // Plugin platform (P10): lifecycle state machine over durable rows;
  // database-backed only, same honesty rule. Trusted packages assemble
  // through the official Cordis Context (allow-listed modules only); tests
  // may inject an activator explicitly.
  let officeRuntime: ReturnType<typeof createOfficePluginExecutor> | null = null;
  const pluginPlatform = pool
    ? new PluginPlatformService(new PgPluginPlatformStore(pool), {
        activator:
          options.pluginActivator ??
          new CordisPluginActivator(runtime.context, {
            [`${OFFICE_PACKAGE_NAMESPACE}/${OFFICE_PACKAGE_KEY}@${OFFICE_PACKAGE_VERSION}`]:
              firstPartyOfficeModule(() => officeRuntime !== null)
          })
      })
    : null;
  // Artifact storage (P13): metadata rows in PostgreSQL plus content-addressed
  // blobs behind the BlobStore port — a confined filesystem directory or
  // S3-compatible object storage per config.artifacts; disabled without the
  // database — same honesty rule as the catalog and plugin surfaces.
  const artifactMeta = pool && config.artifacts ? new PgArtifactMetaStore(pool) : null;
  // Hoisted (E01 round-5): the blob plane is shared by the artifact routes and
  // the execution-binding skill authority, which reads v2 entry bytes through
  // the SAME authorized content-addressed store.
  const blobStore =
    config.artifacts === null
      ? null
      : config.artifacts.s3 !== null
        ? new S3ArtifactBlobStore(config.artifacts.s3)
        : config.artifacts.directory !== null
          ? new FsBlobStore(config.artifacts.directory)
          : null;
  const artifacts =
    artifactMeta !== null && blobStore !== null
      ? new ArtifactService(artifactMeta, blobStore)
      : null;
  // Identity resource-authorization plane (P01b/P01c, round-22 wiring): the
  // directory-backed services that judge user AND service subjects. Two
  // authorization instances break the create/judge cycle — the service-account
  // service gates itself through the user-subject instance, while resource
  // judgments (standard plugin platform, installed MCP, catalog admin) run on
  // the service-wired one (pattern pinned by
  // tests/identity-authorization-resource-pg.test.ts).
  const identityTransactor = pool ? new PgIdentityTransactor(pool) : null;
  const identityAudit = new PgIdentityAuditWriter();
  const roleDirectory = pool ? new PgRoleDirectoryStore(pool) : null;
  const userAuthorization =
    identityStore && identityTransactor && roleDirectory
      ? new IdentityAuthorizationService({
          users: identityStore,
          directory: roleDirectory,
          transactor: identityTransactor,
          audit: identityAudit,
          customRolesEnabled: config.identity.customRoles.enabled
        })
      : null;
  const serviceAccounts =
    pool && userAuthorization && identityTransactor
      ? new ServiceAccountService({
          store: new PgServiceAccountStore(pool),
          authorization: userAuthorization,
          transactor: identityTransactor,
          audit: identityAudit
        })
      : null;
  const resourceAuthorization =
    identityStore && identityTransactor && roleDirectory && serviceAccounts
      ? new IdentityAuthorizationService({
          users: identityStore,
          directory: roleDirectory,
          serviceAccounts: serviceAccounts.authority,
          transactor: identityTransactor,
          audit: identityAudit
        })
      : null;
  // Standard plugin stack (P25, round-22 wiring): the resource-operation
  // authority is the identity authorization plane through the thin adapters
  // whose ONLY basis is the mapping contract in
  // packages/identity/src/resource-permissions.ts. Until the 0050 seed
  // migration runs, the new codes answer unknown_permission — fail-closed.
  const standardAuthority: StandardAuthority | null = resourceAuthorization
    ? {
        authorize: (actor, action, _target) =>
          resourceAuthorization
            .authorize({
              subjectId: actor.subjectId,
              subjectKind: actor.subjectKind,
              scope: { kind: 'tenant', tenantId: actor.tenantId },
              permission: STANDARD_ACTION_PERMISSIONS[action]
            })
            .then((decision) => decision.allowed)
      }
    : null;
  const mcpPolicy: InstalledMcpPolicy | null = resourceAuthorization
    ? {
        // Round 25 production wiring: the workspace dimension is a configured
        // deployment fact (config.runtime.workspaceId scopes every execution
        // principal in this profile), not a package/request claim; the actor
        // record carries the trusted subject. The owner still rejects any
        // principal whose tenant/subject disagree with the platform actor
        // (principal_mismatch), and source never participates in the approval
        // scope — no live request channel exists at startup resume, so the
        // server-internal derivation claims 'trusted-local', never a session.
        activationPrincipal: (context) =>
          Promise.resolve({
            tenantId: context.actor.tenantId,
            workspaceId: config.runtime.workspaceId,
            subjectId: context.actor.subjectId,
            subjectKind: context.actor.subjectKind,
            source: 'trusted-local'
          }),
        authorize: ({ principal, operation }) =>
          resourceAuthorization
            .authorize({
              subjectId: principal.subjectId,
              subjectKind: principal.subjectKind,
              scope: { kind: 'tenant', tenantId: principal.tenantId },
              permission: INSTALLED_MCP_ACTION_PERMISSIONS[operation]
            })
            .then((decision) => decision.allowed)
      }
    : null;
  // Late-bound delegate (InstalledMcpOptions contract): the owner is a
  // StandardPluginService option, yet reads the service back for inspect /
  // authorizeComponent. The ref is assigned synchronously below, before any
  // owner operation can run.
  const standardPluginsRef: { current: StandardPluginService | null } = { current: null };
  // Hoisted (round 25): the MCP admin HTTP surface lists approvals through the
  // SAME store instance the owner writes.
  const installedMcpStore = pool ? new PgInstalledMcpStore(pool) : null;
  // Elicitation decision port (round 25): parks peer input requests until an
  // authorized operator settles them over HTTP; fail-closed when absent.
  const mcpInputDecisions = installedMcpStore ? new McpInputDecisionRegistry() : null;
  const installedMcp =
    pool && installedMcpStore && artifacts && secretsBox && mcpPolicy && mcpInputDecisions
      ? new InstalledMcpOwner({
          store: installedMcpStore,
          platform: {
            inspect: (actor, id) => {
              const service = standardPluginsRef.current;
              if (!service) throw new Error('Standard plugin service is not assembled');
              return service.inspect(actor, id);
            },
            authorizeComponent: (actor, id, componentId, expected, digest) => {
              const service = standardPluginsRef.current;
              if (!service) throw new Error('Standard plugin service is not assembled');
              return service.authorizeComponent(actor, id, componentId, expected, digest);
            }
          },
          artifacts,
          policy: mcpPolicy,
          secrets: secretsBox,
          intents: new PgMcpIntentStore(pool),
          decisions: mcpInputDecisions,
          limits: { closeTimeoutMs: mcpOwnerCloseTimeoutMs },
          ownerLeaseTtlMs: 30_000,
          ownerLeaseRenewMs: 5_000,
          onOwnerDiagnostic: (event) => {
            monitor.record({
              layer: 'L3',
              level: event.name === 'lease_renew_failed' ? 'warn' : 'error',
              component: 'protocol-mcp',
              name: `installed_mcp.${event.name}`,
              message: `${event.bindingId} (tenant ${event.tenantId}): ${event.message}`
            });
          }
        })
      : null;
  const standardPluginStore = pool ? new PgPluginPlatformStore(pool) : null;
  const standardPlugins =
    standardPluginStore && artifacts && standardAuthority
      ? new StandardPluginService(standardPluginStore, {
          artifacts,
          authority: standardAuthority,
          owners: installedMcp ? { 'mcp-server': installedMcp } : {}
        })
      : null;
  standardPluginsRef.current = standardPlugins;
  const standardMcpCatalog =
    standardPluginStore && installedMcpStore && installedMcp
      ? new StandardMcpPluginCatalog({
          standard: standardPluginStore,
          installed: installedMcpStore,
          isOwnedReady: (bindingId) => installedMcp.isOwnedReady(bindingId)
        })
      : null;
  // MCP executors (P25d, round-22): one executor per operator-declared served
  // package (config.mcp.servedPackages), registered BEFORE createPluginTarget
  // snapshots the registry below. Operations are a live projection of
  // approved, ready components — an unapproved package declares the capability
  // with zero operations. Resume re-verifies bindings a previous process
  // suspended cleanly; per-binding failures are reported, never thrown into
  // startup.
  if (installedMcp) {
    for (const packageKey of new Set(config.mcp?.servedPackages ?? [])) {
      registerTrustedPluginExecutor(
        createMcpPluginExecutor({ owner: installedMcp, pluginKey: packageKey }).executor
      );
    }
    const resumed = await installedMcp.resumeRecoverable();
    for (const failure of resumed.failed) {
      monitor.record({
        layer: 'L3',
        level: 'error',
        component: 'protocol-mcp',
        name: 'installed_mcp.resume_failed',
        message: `installed MCP binding ${failure.id} (tenant ${failure.tenantId}) failed to resume: ${failure.code}`
      });
    }
  }
  // Skills domain (E01 round-4/6): the binding authority pins skill revisions
  // with verified entry-content digests; database-backed only, same honesty
  // rule as every other surface — without a pool no skill pins are minted and
  // pinned-skill runs fail closed. Round-6: the artifact byte port makes the
  // skills domain itself authorize v2 entry bytes through THIS tenant's live
  // artifact records (upload/proof live in the artifact plane); without the
  // artifact plane v2 publish/read fail closed — a digest alone authorizes
  // nothing.
  const skills = pool
    ? new SkillService(
        new PgSkillStore(pool),
        undefined,
        artifacts ? artifactsSkillAccess(artifacts) : undefined
      )
    : null;
  // Agent authoring (P12a): drafts/editor/revisions over durable rows;
  // database-backed only, same honesty rule as the catalog surface.
  const agentPlatformStore = pool ? new PgAgentPlatformStore(pool) : null;
  const skillPublications =
    pool && skills ? new SkillPublicationService(skills, new PgSkillPublicationStore(pool)) : null;
  const agentPlatform = agentPlatformStore ? new AgentAuthoringService(agentPlatformStore) : null;
  const agentLifecycle = agentPlatformStore ? new AgentLifecycleService(agentPlatformStore) : null;
  const authorizeAgentAuthoring: AgentAuthoringAuthorization = async (actor, agent) => {
    const user = await identity?.userById(actor.userId);
    if (!user || user.tenantId !== actor.tenantId || user.status !== 'active') return false;
    if ((await roleDirectory?.getTenantStatus(actor.tenantId)) !== 'active') return false;
    return (
      (await accountParticipation?.ownsPersonalSpace(actor)) === true ||
      agent.createdBy === actor.userId ||
      hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, 'agent.manage')
    );
  };
  const nativeAgentBuild = agentPlatformStore
    ? new NativeAgentBuildService(agentPlatformStore, authorizeAgentAuthoring)
    : null;
  // Document authority (P14 batch 2): the Host callback surface mounts only
  // with the database (revision/proposal/receipt store), a configured host
  // token key, and the artifact plane carrying attachment bytes — the legacy
  // constructor refused to build the handler without all three.
  const documentStore = pool ? new PgDocumentStore(pool) : null;
  // Notifications (P15 batch 1): database-backed only, owner-scoped self reads.
  const notifications = pool ? new NotificationService(new PgNotificationStore(pool)) : null;
  // KeeCoMem (P16): the memory Cordis plugins mount after collaboration
  // access exists. Without a database the routes stay unmounted (honest 404).
  // The fibers are disposed on shutdown before the pool ends.
  let memoryStores: MemoryService | null = null;
  let coreMemory: CoreMemoryService | null = null;
  let memoryFiber: Fiber | null = null;
  let memoryWorkbench: MemoryWorkbenchService | null = null;
  let memoryWorkbenchFiber: Fiber | null = null;
  // Knowledge bases (P16 batches 3+4): database-backed only (legacy module
  // refused to build without it). The engine assembles from configuration —
  // legacy module.go: '' (unset) is degraded mode, an unknown type fails
  // startup rather than silently degrading.
  const knowledgeEngine: KnowledgeEngineAdapter | null = (() => {
    if (!pool || !config.knowledge) return null;
    switch (config.knowledge.engine) {
      case 'embedded':
        return new EmbeddedKnowledgeEngine(pool);
      case 'fake':
        return new FakeKnowledgeEngine();
      case 'ragflow':
        return new RagflowKnowledgeEngine({
          baseUrl: config.knowledge.ragflow!.baseUrl,
          apiKey: config.knowledge.ragflow!.apiKey,
          timeoutMs: config.knowledge.ragflow!.timeoutMs
        });
    }
  })();
  const knowledge = pool
    ? new KnowledgeService(new PgKnowledgeRepository(pool), knowledgeEngine)
    : null;
  // Memory workbench (P16 batch 5): database-backed only (legacy module
  // refused to build without it). Plugin specs assemble from configuration —
  // legacy module.go parsePluginSpecs/newPlugin: CSV "id=baseUrl" entries,
  // the default provider appended when missing, unknown ids become
  // unavailablePlugin (a registered id whose every call fails bounded).
  const memoryWorkbenchPlugins: MemoryWorkbenchPlugin[] = (() => {
    const configured = config.memoryWorkbench;
    if (!configured) return [];
    const specs: { id: string; baseUrl: string }[] = [];
    for (const part of configured.plugins.split(',')) {
      const trimmed = part.trim();
      if (trimmed === '') continue;
      const cut = trimmed.indexOf('=');
      const id = (cut >= 0 ? trimmed.slice(0, cut) : trimmed).trim().toLowerCase();
      if (id === '') continue;
      specs.push({ id, baseUrl: cut >= 0 ? trimmed.slice(cut + 1).trim() : '' });
    }
    const provider = configured.provider.trim().toLowerCase();
    if (provider !== '' && !specs.some((spec) => spec.id === provider)) {
      specs.push({ id: provider, baseUrl: configured.baseUrl.trim() });
    }
    const seen = new Set<string>();
    const plugins: MemoryWorkbenchPlugin[] = [];
    for (const spec of specs) {
      if (seen.has(spec.id)) continue;
      seen.add(spec.id);
      const baseUrl = spec.baseUrl.replace(/\/+$/, '');
      plugins.push(
        spec.id === 'openviking' || spec.id === 'tl-memory-svc'
          ? new OpenVikingMemoryPlugin(baseUrl)
          : new UnavailableMemoryPlugin(spec.id, baseUrl)
      );
    }
    return plugins;
  })();
  // ASR bridging (P15 batch 4): settings/preferences persist sealed provider
  // credentials, so the surface needs both the database and the secrets box;
  // without them the routes stay unmounted (honest 404, never faked).
  const asr =
    pool && secretsBox
      ? new AsrService(
          new PgAsrStore(pool, {
            seal: (plaintext) => secretsBox.encrypt(plaintext),
            open: (ciphertext) => secretsBox.decrypt(ciphertext)
          })
        )
      : null;
  // Channels (P15 batch 3): the provider-neutral messaging backbone. Provider
  // adapters arrive through the registry seam (channel plugins are the
  // batch-5 evaluation); identity resolution and conversation/runtime
  // bridging stay unwired ports until P01/P12 land — admission fails bounded,
  // never faked.
  //
  // Production profile (P19 batches 34-39): the feishu, wecom, wechat and
  // telegram adapters ARE composed on the database credentials plane
  // (0070+0071+0072) as fidelity ports of the legacy Go plugins —
  // signature-verified ingress (telegram verifies nothing, exactly as
  // legacy) and the real console verification echoes; the dingtalk adapter
  // is the legacy send-only plugin's outbound port. With no credential row a
  // provider surface fails closed (channel_event_credentials → 503
  // channel_event_unavailable for ingress; sender_unavailable for the
  // outbox), so registering adapters never widens the admitted set. The
  // test seam (options.channelAdapters) takes precedence unchanged.
  const channelCredentialsReader = pool ? new PgChannelCredentialsReader(pool) : null;
  const productionChannelAdapters = channelCredentialsReader
    ? [
        createFeishuChannelAdapter({ credentials: channelCredentialsReader }),
        createWecomChannelAdapter({ credentials: channelCredentialsReader }),
        createDingtalkChannelAdapter({ credentials: channelCredentialsReader }),
        createWechatChannelAdapter({ credentials: channelCredentialsReader }),
        createTelegramChannelAdapter({ credentials: channelCredentialsReader })
      ]
    : [];
  const channelRegistry = new ChannelRegistry(options.channelAdapters ?? productionChannelAdapters);
  const channelCipher: OutboundCipher | null = secretsBox
    ? {
        seal: (plaintext, aad) =>
          Promise.resolve(secretsBox.encrypt(plaintext.toString('utf8'), aad)),
        open: (ciphertext, aad) =>
          Promise.resolve(Buffer.from(secretsBox.decrypt(ciphertext, aad), 'utf8'))
      }
    : null;
  const channelOutboundStore = pool ? new PgOutboundStore(pool) : null;
  const channelOutbound =
    channelOutboundStore && channelCipher
      ? new OutboundService(channelOutboundStore, channelCipher)
      : null;
  const channelCompletion = channelOutbound ? new OutboundRunCompletion(channelOutbound) : null;
  const channelRouteStore = pool ? new PgRunCompletionRouteStore(pool) : null;
  const channelDispatcher =
    channelOutboundStore && channelCipher
      ? new OutboundDispatcher(channelOutboundStore, channelCipher, channelRegistry.senders())
      : null;
  const documentAttachments =
    artifacts !== null && artifactMeta !== null
      ? new DocumentHostAttachments(artifacts, artifactMeta)
      : null;
  const documentHost =
    documentStore !== null && config.document !== null && documentAttachments !== null
      ? {
          store: documentStore,
          attachments: documentAttachments,
          authorizeActor: async (actor: DocumentActor): Promise<boolean> => {
            if (!identity || !roleDirectory) {
              throw new Error('Document subject authority unavailable');
            }
            // The current Host wire actor is explicitly a USER. Do not guess a
            // service identity or substitute the operator if that user is absent.
            // userById includes the durable account/membership liveness check.
            const user = await identity.userById(actor.userId);
            if (!user || user.status !== 'active' || user.tenantId !== actor.tenantId) {
              return false;
            }
            return (await roleDirectory.getTenantStatus(actor.tenantId)) === 'active';
          },
          tokens: new HostTokenSigner(
            Buffer.from(config.document.hostTokenKey, 'base64'),
            config.document.hostTokenTtlMs,
            { store: documentStore }
          )
        }
      : null;
  // Office (P14-5b production wiring): executor for agent plugin.keeco-office
  // plus the frontend plugin-tool HTTP path. Requires the Document store and
  // the artifact plane; without either the HTTP invoker stays null (503).
  let officeComputeHost: ComputeHost | null = null;
  if (documentStore !== null && documentAttachments !== null) {
    officeComputeHost = new ComputeHost();
    officeRuntime = createOfficePluginExecutor({
      store: documentStore,
      attachments: officeAttachmentsFromDocumentHost(documentAttachments),
      compute: (job, signal) => officeComputeHost!.run(job, signal),
      installationAuthorizer: firstPartyOfficeAuthorizer()
    });
    registerOrReplaceTrustedPluginExecutor(officeRuntime.executor);
  }
  // Recover only the exact compiled first-party Office release. A persisted
  // active row is never shown to Agents until its Cordis scope is owned here.
  if (pool && pluginPlatform && officeRuntime) {
    const existingOffice = await pool.query<{ tenant_id: string; id: string }>(
      `SELECT i.tenant_id, i.id FROM plugin_installations i
       JOIN plugin_packages p ON p.id = i.package_id AND p.tenant_id = i.tenant_id
       WHERE p.source_namespace = $1 AND p.package_key = $2 AND p.version = $3
         AND p.digest = $4 AND p.trust = 'trusted' AND p.status = 'available'
         AND i.desired_state = 'enabled' AND i.observed_state = 'active'
         AND i.revoked_at IS NULL`,
      [OFFICE_PACKAGE_NAMESPACE, OFFICE_PACKAGE_KEY, OFFICE_PACKAGE_VERSION, OFFICE_PACKAGE_DIGEST]
    );
    for (const row of existingOffice.rows) {
      try {
        await pluginPlatform.resumeActive(row.tenant_id, row.id);
      } catch {
        monitor.record({
          layer: 'L3',
          level: 'error',
          component: 'plugin-platform',
          name: 'office.resume_failed',
          message: `Office installation ${row.id} failed to resume`
        });
      }
    }
  }
  const agentPluginCatalog =
    pluginPlatform && officeRuntime
      ? new FirstPartyOfficeCatalog(pluginPlatform, officeRuntime.executor, standardMcpCatalog)
      : standardMcpCatalog;
  const installFirstPartyOffice = async (tenantId: string) => {
    if (!pluginPlatform || !officeRuntime || !tenantId.trim())
      throw new Error('Office installation requires the live Document executor and database');
    const packages = await pluginPlatform.listPackages(tenantId);
    const existing = packages.find(
      (item) =>
        item.sourceNamespace === OFFICE_PACKAGE_NAMESPACE &&
        item.packageKey === OFFICE_PACKAGE_KEY &&
        item.version === OFFICE_PACKAGE_VERSION
    );
    if (existing && (existing.digest !== OFFICE_PACKAGE_DIGEST || existing.trust !== 'trusted'))
      throw new Error('Existing Office package does not match the compiled first-party release');
    const pkg =
      existing ??
      (await pluginPlatform.registerPackage({
        tenantId,
        sourceNamespace: OFFICE_PACKAGE_NAMESPACE,
        packageKey: OFFICE_PACKAGE_KEY,
        version: OFFICE_PACKAGE_VERSION,
        digest: OFFICE_PACKAGE_DIGEST,
        kind: 'tool',
        trust: 'trusted',
        manifest: { name: 'KeeCo Office', description: 'Document-backed Office tools' }
      }));
    const installed = await pluginPlatform.install({
      tenantId,
      packageId: pkg.id,
      scopeKind: 'tenant',
      idempotencyKey: `first-party-office:${tenantId}:${OFFICE_PACKAGE_VERSION}`
    });
    const installation = installed.installation;
    return pluginPlatform.enable(tenantId, installation.id, installation.controlVersion);
  };
  // Candidate plugin resolution: standard MCP package selections are resolved
  // and re-bound through the same live projection used by the catalog. Stale
  // projection/policy/resource facts fail closed before an immutable candidate
  // provider revision is accepted.
  const pluginResolutions = agentPlatformStore
    ? new CandidatePluginResolutionService(agentPlatformStore, {
        packageSources: agentPluginCatalog,
        binder: agentPluginCatalog
      })
    : null;
  // Model pins resolve against durable non-secret snapshots and live access.
  // Skill pins prove exact revisions and bytes; Agent dependencies still refuse.
  const candidateConfigurations = agentPlatformStore
    ? new CandidateConfigurationService(agentPlatformStore, {
        models: modelPublicationRevisions
          ? modelPublicationResolver(modelPublicationRevisions)
          : null,
        dependencies: skillPublications
          ? skillPublicationResolver(skillPublications, (actor) =>
              authorizeSkill(actor, 'workspace.access')
            )
          : null
      })
    : null;
  // Historical evidence is readable; only the server admission controller
  // produces the checks consumed by the public admission operation.
  const candidateEvidence = agentPlatformStore
    ? new CandidateEvidenceService(agentPlatformStore)
    : null;
  const agentAdmission =
    agentPlatformStore && candidateConfigurations
      ? new AgentAdmissionService(
          agentPlatformStore,
          candidateConfigurations,
          authorizeAgentAuthoring
        )
      : null;
  // Installation desired configuration (P12c batch 6 b-4e): no external port —
  // manifest decoding is local, so the service is always constructible when a
  // store exists.
  const installationConfiguration = agentPlatformStore
    ? new InstallationConfigurationService(agentPlatformStore)
    : null;
  const workflowAuthoring = agentPlatformStore
    ? new WorkflowAuthoringService(agentPlatformStore)
    : null;
  const workflowLifecycle = agentPlatformStore
    ? new WorkflowLifecycleService(agentPlatformStore)
    : null;
  const workflowDebug = agentPlatformStore ? new WorkflowDebugService(agentPlatformStore) : null;
  const agentDebug = agentPlatformStore ? new AgentDebugService(agentPlatformStore) : null;
  // Runtime package drafts (P12c batch 6 b-3a): authoring codec + baseline
  // catalog are native to the package, so the service is always available
  // when the store is. Constructed before ConstructionService so the OCI
  // Studio manifestDraftDigest binding (b-3c) can be injected.
  const runtimePackageDrafts = agentPlatformStore
    ? new RuntimePackageDraftService(agentPlatformStore)
    : null;
  // Runtime package image inspection (P12c batch 6 b-3c): no registry
  // inspector or local image sources adapter exists in this profile, so every
  // image capability fails bounded (503 runtime_package_image_unavailable).
  const runtimePackageImages = agentPlatformStore ? new RuntimePackageImageService({}) : null;
  // Agent construction / build plane (P12c batch 6): durable run rows with an
  // in-process coordinator; no build sandbox adapter in this profile, so
  // artifact builds fail bounded (artifact_build_unavailable + retry).
  const agentConstruction = agentPlatformStore
    ? new ConstructionService(agentPlatformStore, {
        coordinator: new InProcessConstructionCoordinator(),
        ...(runtimePackageDrafts !== null ? { runtimePackageDrafts } : {})
      })
    : null;
  // OCI Studio projection (P12c batch 6 b-2): pure read over durable rows;
  // admission state comes from the lifecycle service port.
  const ociStudio =
    agentPlatformStore && agentLifecycle
      ? new OciStudioService(agentPlatformStore, agentLifecycle)
      : null;
  // Metering durability (P09): the write path is the resilient store — a
  // transient ledger failure lands in the usage_outbox table and the flusher
  // replays it with backoff; the admin read model passes straight through.
  const usageOutbox = pool ? new PgUsageOutboxStore(pool) : null;
  const pgUsageStore = pool ? new PgUsageStore(pool) : null;
  const usageLedger =
    pool && usageOutbox && pgUsageStore ? new ResilientUsageStore(pgUsageStore, usageOutbox) : null;
  const usageFlusher =
    usageOutbox && usageLedger ? new UsageOutboxFlusher(usageOutbox, usageLedger) : null;
  usageFlusher?.start();
  // Non-model metering (P21b 等域的事件入口)：复用同一 PgUsageStore 的非模型
  // 账本与 outbox；持久化失败经 onError 告警，不用内存顶替。下游在无数据库
  // 时必须显式拒绝（null 注入即 unavailable）。
  const nonModelUsage = pgUsageStore
    ? new NonModelUsageMetering(pgUsageStore, {
        onError: (message) => app.log.warn(message)
      })
    : null;
  nonModelUsage?.start();
  // Redis throttles (P08): configured = fail-fast connect; absent = the
  // single-process in-memory windows (multi-replica deployments must set redis).
  const redisConnection = config.redis
    ? await connectRedis({
        address: config.redis.address,
        ...(config.redis.password ? { password: config.redis.password } : {}),
        database: config.redis.database,
        tls: config.redis.tls,
        connectTimeoutMs: config.redis.connectTimeoutMs
      })
    : null;
  const quotaGuard = new QuotaGuard(
    redisConnection
      ? createRateLimiter(redisConnection, new RedisNamespace(config.redis!.keyPrefix))
      : pool
        ? createPgRateWindows(pool)
        : createInMemoryRateWindows()
  );
  // Channel admission limiter (P15 batch 3): Redis window, fail CLOSED — the
  // binding-code claim flow travels this path, so a Redis outage rejects
  // admissions instead of silently dropping the brute-force bound. Without
  // Redis the limiter is absent (legacy: absent only in tests).
  const redisRateLimiter = redisConnection
    ? createRateLimiter(redisConnection, new RedisNamespace(config.redis!.keyPrefix)).forTenant(
        'platform'
      )
    : null;
  const wiredChannelLimiter: ChannelAdmissionLimiter | null = redisRateLimiter
    ? {
        allowChannelInbound: async (provider, providerUserId) => {
          let result;
          try {
            result = await redisRateLimiter.consume(
              // RedisNamespace rejects ':' inside a key segment; '-' keeps the
              // legacy bucket shape without tripping the separator guard.
              `channel-inbound-${provider}-${providerUserId}`,
              config.channels?.inboundRateLimit ?? 60,
              config.channels?.inboundRateWindowMs ?? 60_000
            );
          } catch {
            throw new ChannelRateLimitError(null); // fail closed
          }
          if (!result.allowed)
            throw new ChannelRateLimitError(Math.max(result.resetAtMs - Date.now(), 0));
        }
      }
    : null;
  const channelAdmissionLimiter =
    options.channelAdmissionLimiter !== undefined
      ? options.channelAdmissionLimiter
      : wiredChannelLimiter;
  // P01 channel binding plane (P19 batch 42): composed on the durable stores
  // — PG binding table (single source of truth) + Redis single-use codes
  // (the failure-lockout bound of record). Without the database, or without
  // Redis for the code store, the plane stays unwired and every binding
  // surface keeps its legacy bounded answer (503 channel_binding_unavailable
  // on issue/bind) — the gap is reported, never faked.
  const channelBindingService =
    pool && redisConnection && config.redis
      ? new ChannelBindingService({
          codes: new RedisChannelBindingCodeStore(
            redisConnection,
            new RedisNamespace(config.redis.keyPrefix)
          ),
          bindings: new PgExternalIdentityBindingRepository(pool),
          users: {
            credentialById: async (tenantId, userId) => {
              const result = await pool.query(
                `SELECT id, tenant_id, status FROM identity_users WHERE id = $1 AND tenant_id = $2`,
                [userId, tenantId]
              );
              const row = result.rows[0];
              return row === undefined
                ? null
                : {
                    userId: String(row['id']),
                    tenantId: String(row['tenant_id']),
                    status: String(row['status'])
                  };
            }
          },
          audit: {
            record: async (entry) => {
              // Legacy channel binding audit is best-effort and not
              // transactional with the bind (service audits around the
              // repository write), so a direct pool insert is faithful.
              await pool.query(
                `INSERT INTO identity_audit_log
                   (tenant_id, actor_user_id, action, resource_type, resource_id, payload, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, now())`,
                [
                  entry.tenantId ?? '',
                  entry.actorUserId ?? '',
                  entry.action,
                  entry.resourceType,
                  entry.resourceId,
                  JSON.stringify(entry.payload)
                ]
              );
            }
          }
        })
      : null;
  const channelBindingUserReader = {
    credentialById: async (tenantId: string, userId: string) => {
      if (!pool) return null;
      const result = await pool.query(
        `SELECT id, tenant_id, status FROM identity_users WHERE id = $1 AND tenant_id = $2`,
        [userId, tenantId]
      );
      const row = result.rows[0];
      return row === undefined
        ? null
        : {
            userId: String(row['id']),
            tenantId: String(row['tenant_id']),
            status: String(row['status'])
          };
    }
  };
  // Identity resolution for admission (P01 batch 42 + enterprise batch 44):
  // channel-only providers resolve through the durable binding; enterprise
  // providers (feishu/wecom/dingtalk) resolve through the enabled-provider
  // corp → tenant mapping over enterprise_auth_settings (0059) plus the
  // binding in that tenant — the legacy ResolveActor contract verbatim.
  const channelIdentityResolver: ChannelIdentityResolver = pool
    ? {
        resolveActor: async (provider, providerTenantId, providerUserId) => {
          try {
            return await resolveChannelActor(
              {
                bindings: new PgExternalIdentityBindingRepository(pool),
                users: channelBindingUserReader,
                tenants: {
                  getById: async (tenantId) => {
                    const result = await pool.query(
                      `SELECT id, status FROM identity_tenants WHERE id = $1`,
                      [tenantId]
                    );
                    const row = result.rows[0];
                    return row === undefined
                      ? null
                      : { id: String(row['id']), status: String(row['status']) };
                  }
                },
                enterprise: new PgChannelEnterpriseTenantReader(pool)
              },
              provider,
              providerTenantId,
              providerUserId
            );
          } catch (error) {
            if (error instanceof ChannelBindingError && error.code === 'channel_identity_unbound')
              throw new ChannelError(
                'channel_identity_unbound',
                'messaging: channel identity is not bound'
              );
            throw new ChannelError(
              'channel_unavailable',
              'messaging: channel identity resolution is unavailable'
            );
          }
        }
      }
    : unwiredChannelIdentities;
  const channelBinder: ChannelHostBinder | null = channelBindingService
    ? {
        bindChannelIdentity: (provider, providerUserId, displayName, code) =>
          channelBindingService.bind(provider, providerUserId, displayName, code)
      }
    : null;
  // channelInbound is composed after the collaboration service below (P12
  // batch 43): the conversation starter bridge consumes that service.
  // Pricing comes from the catalog row itself (0006 models.pricing); an
  // unpriced model meters with a null cost, never a zero.
  const usagePricing: UsagePricingResolver | null = catalogStore
    ? {
        pricingFor: async ({ tenantId, modelCatalogId }) => {
          if (!modelCatalogId) return null;
          const model = await catalogStore.getModel(tenantId, modelCatalogId);
          return model?.pricing ?? null;
        }
      }
    : null;
  const usageMeter = usageLedger ? new UsageMeter(usageLedger, usagePricing) : null;
  // Model binding (E01): dispatched runs authorize as their OWN principal —
  // the trusted invocation context derived from the persisted binding — and
  // the dispatch client verifies the sealed model semantics at its single,
  // final resolution before the wire (quota, adapter and metering all consume
  // that one result). Legacy/ad-hoc calls keep the runtime worker principal
  // with the same default resolution. The YAML models.default block remains an
  // explicit dev override for catalog-less environments only; the echo adapter
  // is the labeled development stand-in, never a model integration.
  const runtimeModelPrincipal: ModelPrincipal = {
    tenantId: config.runtime.tenantId,
    userId: config.runtime.workerId
  };
  const resolveDefaultModelId = async (
    store: ModelCatalogStore,
    principal: ModelPrincipal
  ): Promise<string> => {
    const preference =
      (await store.getPreference(principal.tenantId, principal.userId, 'tenant')) ??
      (await store.getPreference(principal.tenantId, principal.userId, 'personal'));
    if (preference) return preference.defaultModelId;
    const models = await store.listModels(principal.tenantId, {
      ownerUserId: null,
      status: 'enabled'
    });
    const first = models[0];
    if (!first)
      throw new Error(
        'No enabled platform model in the database catalog; add one via the model catalog API'
      );
    return first.modelId;
  };
  const databaseModelClient: ModelClient | null =
    catalogStore && catalogCredentials && modelPolicy
      ? createGovernedDispatchModelClient({
          store: catalogStore,
          policy: modelPolicy,
          credentials: catalogCredentials,
          fallbackPrincipal: runtimeModelPrincipal,
          resolveDefaultIdentifier: resolveDefaultModelId,
          quotaGuard,
          usageMeter,
          traceSink,
          onError: (message) => app.log.warn({ component: 'traces' }, message)
        })
      : null;
  // Session-user inference (self gateway): an AD-HOC call — per-request
  // principal and identifier without fabricating a trusted InvocationContext
  // (the dispatch client reserves that for sealed run bindings and refuses
  // hand-built ones). Same single verified resolution underneath.
  const sessionModelCall =
    catalogStore && catalogCredentials && modelPolicy
      ? createAdHocModelCall({
          store: catalogStore,
          policy: modelPolicy,
          credentials: catalogCredentials
        })
      : null;
  const provider = databaseModelClient ? null : (config.models?.default ?? null);
  const modelClient: ModelClient =
    options.modelClient ??
    databaseModelClient ??
    (provider
      ? provider.protocol === 'anthropic.messages'
        ? new AnthropicMessagesModelAdapter({
            baseUrl: provider.baseUrl,
            model: provider.model,
            apiKey: provider.apiKey,
            timeoutMs: provider.timeoutMs,
            maxTokens: provider.maxTokens,
            id: `provider:${provider.protocol}`
          })
        : new OpenAIChatModelAdapter({
            baseUrl: provider.baseUrl,
            model: provider.model,
            apiKey: provider.apiKey,
            timeoutMs: provider.timeoutMs,
            maxTokens: provider.maxTokens,
            id: `provider:${provider.protocol}`
          })
      : new EchoModelAdapter());
  // Tool code runs in an isolated child process, never in the gateway. A
  // bare child process is a process boundary only — untrusted tools are
  // refused on it; they require sandbox.isolation: 'os' (macOS Seatbelt).
  // Local-trusted capabilities keep priority; the sandbox only takes what it
  // explicitly registers. Not configured = no out-of-process tools at all.
  const sandbox = config.sandbox
    ? new IsolatedProcessTarget({
        tools: config.sandbox.tools,
        timeoutMs: config.sandbox.timeoutMs,
        isolation: config.sandbox.isolation,
        readyTimeoutMs: config.sandbox.readyTimeoutMs,
        maxOutputBytes: config.sandbox.maxOutputBytes,
        denyReadPaths: config.sandbox.denyReadPaths,
        id: 'isolated-sandbox',
        onEvent: (name, message) =>
          monitor.record({
            layer: 'L3',
            level: 'warn',
            component: 'sandbox',
            name,
            message
          })
      })
    : null;
  // One capability registry for submission-time fact sealing AND dispatch-time
  // execution (E01): the resolver admits a capability only on a target in this
  // array, and the dispatcher executes on the same instances — sealed facts and
  // executed calls can never disagree.
  const pluginTarget = createPluginTarget(
    trustedPluginExecutors,
    'plugin-platform',
    installedMcp ? [createMcpPluginExecutorResolver(installedMcp)] : []
  );
  const targets = [
    new LocalTrustedTarget(modelClient, builtinTestCapabilities()),
    pluginTarget,
    ...(sandbox ? [sandbox] : [])
  ];
  // E01 execution-binding authority (official Cordis plugin, rule 8): mounted
  // on the platform runtime context only in the authenticated profile. The
  // composition root contributes dependencies and nothing else — identity
  // (account liveness), agent lifecycle + candidate configuration (release
  // pins and the release's model/skill/plugin selections), the model catalog
  // (authorized resolution + credential authority), skills revisions,
  // plugin-platform rows, the shared targets, the scope. The domain compiler
  // itself is ExecutionBindingAuthority in @keeco/agent-runtime; with a
  // missing model authority (no database catalog) it refuses every
  // authenticated submission — the echo stand-in never degrades into one.
  let executionBinding: ExecutionBindingService | null = null;
  if (identity) {
    const bindingFiber: Fiber = runtime.context.plugin(executionBindingPlugin, {
      account: accountAuthorityOf(identity),
      agents: agentLifecycle ? agentPinAuthorityOf(agentLifecycle, candidateConfigurations) : null,
      model:
        catalogStore && modelPolicy
          ? modelAuthorityOf(catalogStore, modelPolicy, catalogCredentials)
          : null,
      skills: skills ? skillAuthorityOf(skills) : null,
      plugins: pluginPlatform,
      // P25b/P01c (round-22 wiring): service-kind subjects are judged through
      // the scope-aware service-account liveness port over the SAME
      // service-account authority and gateway key store assembled above;
      // without a database the port stays null and the authority REFUSES them
      // (missing_service) instead of treating them as bootstrap-minted users.
      services:
        serviceAccounts && gatewayKeyStore
          ? serviceAccountLivenessAuthorityOf(serviceAccounts.authority, gatewayKeyStore)
          : null,
      targets,
      scope
    });
    await bindingFiber; // activation settled (or startup fails honestly)
    executionBinding = runtime.context.executionBinding;
  }
  const collaborationContext = new CollaborationContextService(collaborationStore, {
    allowTrustedLocal: !identity
  });
  const service = new AgentRunService({
    contextReader: collaborationContext,
    store: runStore,
    targets,
    authority: config.runtime.authority,
    scope,
    workerId: config.runtime.workerId,
    leaseTtlMs: config.runtime.leaseTtlMs,
    // O05: bounded concurrent dispatch + lease renewal for long calls. null
    // lets the service derive leaseTtlMs/3 (floor 500ms).
    maxConcurrentAttempts: config.runtime.maxConcurrentAttempts,
    ...(config.runtime.leaseRenewIntervalMs !== null
      ? { leaseRenewIntervalMs: config.runtime.leaseRenewIntervalMs }
      : {}),
    context: runtime.agentContext,
    principalScope: true,
    // E01 authenticated mode: the official execution-binding plugin (mounted
    // on the platform runtime context) is the single admission authority —
    // submission resolves and seals, dispatch revalidates the sealed facts,
    // recovery quarantines binding-less active runs. Without identity the
    // trusted-local profile keeps its documented binding-free semantics.
    ...(executionBinding
      ? {
          resolver: executionBinding,
          revalidator: executionBinding,
          instructions: executionBinding
        }
      : {}),
    // E01 H1 (round-9 production wiring): the authoritative history reader
    // over the SAME ledger this service dispatches from. Submissions that
    // carry server-validated prior-run references now validate and load
    // through it; before this wiring they failed closed with
    // history_unavailable (503) rather than executing as empty history.
    history: createRunHistoryReader(runStore),
    onObservation: (observation) =>
      monitor.record({
        layer: observation.layer,
        level: observation.level,
        component: observation.component,
        name: observation.name,
        message: observation.runId
          ? `${observation.message} (run ${observation.runId})`
          : observation.message
      })
  });
  const collaborationDefaults = pool ? new PgCollaborationDefaultsStore(pool) : null;
  const collaborationObservations = pool ? new PgCollaborationObservations(pool) : null;
  const collaborationResources =
    pool && documentStore
      ? new CollaborationResourceService(
          new PgCollaborationResources(pool),
          new DocumentResourceSources(documentStore, documentAttachments)
        )
      : null;
  const resourceProjection =
    pool && collaborationResources
      ? new PgCollaborationResourceProjection(pool, collaborationResources, async (actor) => {
          if (!identity || !roleDirectory)
            throw new Error('Resource subject authority unavailable');
          const user = await identity.userById(actor.userId);
          return (
            !!user &&
            user.status === 'active' &&
            user.tenantId === actor.tenantId &&
            (await roleDirectory.getTenantStatus(actor.tenantId)) === 'active'
          );
        })
      : null;
  const collaboration = new CollaborationService({
    ...(resourceProjection ? { resourceProjection } : {}),
    ...(collaborationObservations ? { observations: collaborationObservations } : {}),
    ...(collaborationDefaults ? { defaults: collaborationDefaults } : {}),
    context: collaborationContext,
    store: collaborationStore,
    runs: service,
    runLedger: runStore,
    scope,
    // O04: fan-out branches resolve through the real admission chain
    // (installation → release pin → revision digest → candidate → live
    // decision), never the default stand-in. Trusted-local (no database)
    // keeps the documented default resolver.
    ...(agentLifecycle
      ? { publishedAgents: publishedAgentResolverOf(agentLifecycle, candidateConfigurations) }
      : {}),
    onObservation: (observation) =>
      monitor.record({
        layer: observation.layer,
        level: observation.level,
        component: observation.component,
        name: observation.name,
        message: observation.collaborationId
          ? `${observation.message} (collaboration ${observation.collaborationId})`
          : observation.message
      })
  });
  // P19 batch 45: the channel run launcher — the legacy
  // CollaborationChannelDriver port. Launch watches one admitted run to its
  // durable boundary and feeds the terminal outcome into the channel reply
  // loop exactly once; the same projection implements RunOutcomeReader for
  // the run-completion reconciler, which is the restart-recovery path when
  // the in-process callback is gone.
  const channelLauncher = new ChannelRunLauncher({ collaboration });
  const channelOutcomeReader: RunOutcomeReader = channelLauncher;
  const channelReconciler =
    channelRouteStore && channelCompletion
      ? new RunCompletionReconciler(channelRouteStore, channelOutcomeReader, channelCompletion)
      : null;
  // P12 (batch 43): the inbound channel plane admits into real conversations
  // through the migrated collaboration service. The starter is the legacy
  // orchestration adapter port: channel session id = collaboration id,
  // command/request-key replay dedupes runs, created=false on exact replay.
  // Without the collaboration service this falls back to the unwired stub;
  // the service is always composed (PG or in-memory store), so the default
  // bridge is live and the identity gate remains the admission boundary.
  const channelInbound = new InboundService({
    identities: options.channelIdentities ?? channelIdentityResolver,
    conversations:
      options.channelConversations ??
      new ChannelConversationStarter({
        collaboration,
        scope
      }),
    launcher:
      channelCompletion && channelReconciler ? (options.channelLauncher ?? channelLauncher) : null,
    completion: channelCompletion,
    routes: channelReconciler,
    outbound: channelOutbound,
    statusNotice: config.channels?.statusNoticeEnabled ?? true,
    admissionLimiter: channelAdmissionLimiter,
    onWarn: (message, context) => app.log.warn(context, message)
  });
  // Core memory (P16 batch 2): self + collaboration memory snapshots and CAS
  // updates over the identity/agent/collaboration memory columns. Database-
  // backed only; without a pool the routes stay unmounted (honest 404).
  const coreMemoryCollaborationAccess: CoreMemoryCollaborationAccess = {
    requireMembership: async (actor, collaborationId) => {
      const record = await collaboration.getCollaboration(collaborationId);
      if (!record || record.tenantId !== actor.tenantId)
        throw new MemoryError('collaboration_not_found', 'No such collaboration.');
      const member = await collaboration.membership(collaborationId, 'human', actor.userId);
      if (!member || member.status !== 'active')
        throw new MemoryError(
          'collaboration_membership_required',
          'Core memory requires an active collaboration membership.'
        );
    },
    listCollaborators: async (_actor, collaborationId) => {
      const participants = await collaboration.listParticipants(collaborationId);
      return participants.map((participant) => ({
        principalType: participant.principalType,
        principalId: participant.principalId,
        role: participant.role,
        status: participant.status
      }));
    }
  };
  if (pool) {
    memoryFiber = runtime.context.plugin(
      createMemoryPlugin({
        stores: new PgMemoryStoreRepository(pool),
        core: {
          collaborations: coreMemoryCollaborationAccess,
          memory: new PgCoreMemoryCollaborationStore(pool),
          identities: new PgCoreMemoryIdentityStore(pool),
          agents: new PgCoreMemoryAgentStore(pool),
          guide: loadBundledCoreMemoryGuide()
        }
      }),
      memoryConfigSchema.parse({})
    );
    await memoryFiber;
    memoryStores = runtime.context.memory.stores;
    coreMemory = runtime.context.memory.core;
    memoryWorkbenchFiber = runtime.context.plugin(
      createMemoryWorkbenchPlugin({
        store: new PgMemoryWorkbenchStore(pool),
        plugins: memoryWorkbenchPlugins
      }),
      memoryWorkbenchConfigSchema.parse({})
    );
    await memoryWorkbenchFiber;
    memoryWorkbench = runtime.context.memoryWorkbench.workbench;
  }
  // Matter (协作事项, P16 batch 6/7a): board, members, memory, workspace and
  // collaboration binding surfaces. Database-backed only; without a pool the
  // routes stay unmounted (honest 404), like the legacy module.
  const matterIdClock = (): Date => new Date();
  const matterIds = (_prefix: string): string => newEntityId();
  const matter = pool
    ? new MatterService({
        store: PgMatterStore.forPool(pool),
        ids: matterIds,
        now: matterIdClock,
        workspaceId: config.runtime.workspaceId
      })
    : null;
  const app = Fastify({
    logger:
      config.logging.level === 'silent'
        ? false
        : {
            level: config.logging.level,
            redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]']
          },
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => newEntityId(),
    requestIdHeader: false,
    bodyLimit: 65536,
    // Every long-lived surface owns an explicit preClose hook (SSE, WebSocket,
    // dispatch). Once those hooks settle, remaining browser HTTP connections
    // are passive/stale and must not hold the process past its shutdown fence.
    forceCloseConnections: true,
    // Legacy chi had no param length cap; the plugin tool surface validates
    // path values itself at ≤256 chars, so the router must let them through.
    maxParamLength: 256,
    requestTimeout: 15000,
    keepAliveTimeout: 5000
  });
  const streams = new Set<() => void>();
  // Single-flight execution pump (R09): interval ticks, HTTP submit/rewind
  // kicks and legacy-WS command kicks all funnel through one pass, so a slow
  // model call can never stack overlapping dispatch loops. A kick while a pass
  // is in flight schedules exactly one follow-up. Runs live in the ledger, so
  // they keep advancing regardless of client connections — a disconnect never
  // implicitly cancels a task.
  let pumpRunning = false;
  let pumpAgain = false;
  let pumpClosing = false;
  let pumpSettled: Promise<void> = Promise.resolve();
  const runPass = async (): Promise<void> => {
    try {
      await service.recover();
      await service.dispatchAll();
    } catch (error) {
      monitor.record({
        layer: 'L3',
        level: 'error',
        component: 'agent-runtime',
        name: 'dispatch.tick_failed',
        message: error instanceof Error ? error.message : 'dispatcher tick failed'
      });
    }
    try {
      await collaboration.reconcileAll();
    } catch (error) {
      monitor.record({
        layer: 'L1',
        level: 'error',
        component: 'collaboration',
        name: 'reconcile.tick_failed',
        message: error instanceof Error ? error.message : 'reconcile tick failed'
      });
    }
  };
  const kickExecution = (): void => {
    if (pumpClosing) return;
    if (pumpRunning) {
      pumpAgain = true;
      return;
    }
    pumpRunning = true;
    pumpSettled = (async () => {
      try {
        do {
          pumpAgain = false;
          await runPass();
        } while (pumpAgain);
      } finally {
        pumpRunning = false;
      }
    })();
  };
  const tickMs = Math.max(5_000, Math.floor(config.runtime.leaseTtlMs / 2));
  const dispatcher = setInterval(kickExecution, tickMs);
  dispatcher.unref();
  // Resume durable work as soon as the application is ready. Waiting for the
  // lease-renewal interval leaves terminal projection repairs idle after restart.
  app.addHook('onReady', async () => {
    kickExecution();
  });
  let automation: AutomationHost | null = null;
  let automationFiber: Fiber | null = null;
  if (pool && executionBinding && agentLifecycle) {
    automationFiber = runtime.context.plugin(
      createAutomationPlugin({
        pool,
        execution: new NativeAutomationExecution({
          pool,
          ledger: runStore,
          runs: service,
          resolver: executionBinding,
          lifecycle: agentLifecycle,
          workspaceId: scope.workspaceId,
          onAdmitted: kickExecution
        }),
        onError: () => app.log.error('Automation pass failed; durable work remains recoverable')
      })
    );
    await automationFiber;
    automation = runtime.context.automation;
  }

  // Channel outbox dispatcher + run-completion reconciler (P15 batch 3): the
  // composition root drives the legacy 2s scan loops; both are durable PG
  // workers, so process shutdown simply stops ticking (leases recover).
  const channelOutboundTick = channelDispatcher
    ? setInterval(() => {
        void channelDispatcher.dispatchDue().catch((error: unknown) => {
          monitor.record({
            layer: 'L3',
            level: 'error',
            component: 'channels',
            name: 'outbound.tick_failed',
            message: error instanceof Error ? error.message : 'channel outbound tick failed'
          });
        });
      }, channelDispatcher.scanIntervalMs)
    : null;
  channelOutboundTick?.unref();
  const channelReconcileTick = channelReconciler
    ? setInterval(() => {
        void channelReconciler.reconcileOnce().catch((error: unknown) => {
          monitor.record({
            layer: 'L3',
            level: 'error',
            component: 'channels',
            name: 'reconcile.tick_failed',
            message: error instanceof Error ? error.message : 'channel reconcile tick failed'
          });
        });
      }, channelReconciler.scanIntervalMs)
    : null;
  channelReconcileTick?.unref();
  // Knowledge ingestion lifecycle poller (P16 batch 4): the legacy 30s
  // RunProgressPoller sweep (limit 50); a null engine sweeps nothing.
  const knowledgePollTick = knowledge
    ? setInterval(() => {
        void knowledge.pollIngestionProgress(50).catch((error: unknown) => {
          monitor.record({
            layer: 'L3',
            level: 'error',
            component: 'knowledge',
            name: 'lifecycle.sweep_failed',
            message: error instanceof Error ? error.message : 'knowledge lifecycle sweep failed'
          });
        });
      }, 30_000)
    : null;
  knowledgePollTick?.unref();
  // Trace rolling archiver (追踪板块): completed traces older than
  // hotRetentionDays move to object storage on a steady tick; archiving stays
  // off when traces.archive is null. A durable PG + idempotent-object worker:
  // shutdown stops ticking and the next process's passes converge (ledger
  // ON CONFLICT + deterministic keys). The in-flight guard keeps ticks from
  // overlapping when a pass runs long.
  const tracePool = pool;
  let traceArchiveRunning = false;
  const traceArchiveTick =
    tracePool && config.traces.archive
      ? setInterval(() => {
          if (traceArchiveRunning) return;
          traceArchiveRunning = true;
          void archiveDueTraces({
            pool: tracePool,
            store: traceObjectStore,
            tenantId: config.runtime.tenantId,
            hotRetentionDays: config.traces.hotRetentionDays
          })
            .then((report) => {
              if (report.deleted > 0 || report.scanned > 0) {
                monitor.record({
                  layer: 'L5',
                  level: report.reconciled ? 'info' : 'error',
                  component: 'traces',
                  name: report.reconciled ? 'traces.archive_pass' : 'traces.archive_unreconciled',
                  message: `trace archive pass: scanned=${report.scanned} archived=${report.deleted} bytes=${report.bytes} reconciled=${report.reconciled}`
                });
              }
            })
            .catch((error: unknown) => {
              monitor.record({
                layer: 'L5',
                level: 'error',
                component: 'traces',
                name: 'traces.archive_failed',
                message: error instanceof Error ? error.message : 'trace archive pass failed'
              });
            })
            .finally(() => {
              traceArchiveRunning = false;
            });
        }, config.traces.archiveIntervalMinutes * 60_000)
      : null;
  traceArchiveTick?.unref();
  const personalSpaceCleanup = pool
    ? new PersonalSpaceCleanup(pool, blobStore, traceObjectStore)
    : null;
  let cleanupPass = Promise.resolve();
  const cleanupTick = personalSpaceCleanup
    ? setInterval(() => {
        cleanupPass = cleanupPass
          .then(() => personalSpaceCleanup.runOnce())
          .catch((error: unknown) => {
            app.log.warn(
              { component: 'personal-space-cleanup', err: error },
              'Personal-space byte cleanup remains pending'
            );
          });
      }, 30000)
    : null;
  cleanupTick?.unref();
  app.decorateRequest('sessionPrincipal', null);
  app.decorateRequest('accountPrincipal', null);
  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    if (!sessionGuard) return;
    const pathname = request.url.split('?')[0]!;
    // Random receipts survive session erasure and expose only ID/status.
    if (
      request.method === 'GET' &&
      (pathname === '/api/v1/account/deletion-status' ||
        pathname === '/api/v1/account/closure-status')
    )
      return;
    if (
      !PROTECTED_API_PREFIXES.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
      )
    )
      return;
    const principal = await sessionGuard.require(request, reply);
    if (principal) request.sessionPrincipal = principal;
  });
  app.addHook('onSend', async (_request, reply, payload) => {
    if (String(reply.getHeader('content-type')).startsWith('text/html'))
      reply.header('cache-control', 'no-store');
    return payload;
  });
  app.setErrorHandler((error, request, reply) => {
    const candidate =
      error instanceof Error && 'statusCode' in error ? error.statusCode : undefined;
    const statusCode =
      typeof candidate === 'number' && candidate >= 400 && candidate < 500 ? candidate : 500;
    app.log.error({ requestId: request.id, statusCode }, 'Request failed');
    reply.code(statusCode).send({
      error: {
        code: statusCode === 500 ? 'INTERNAL_ERROR' : 'INVALID_REQUEST',
        message: statusCode === 500 ? 'Request could not be completed' : 'Invalid request',
        requestId: request.id
      }
    });
  });
  app.addHook('preClose', async () => {
    const preCloseStarted = performance.now();
    const preCloseDeadline = Date.now() + 7_000;
    const settlePhase = async (name: string, work: Promise<unknown>): Promise<void> => {
      const phaseStarted = performance.now();
      const remaining = Math.max(1, preCloseDeadline - Date.now());
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          work,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`Pre-close phase ${name} exceeded shutdown deadline`)),
              remaining
            );
          })
        ]);
        app.log.info(
          {
            component: 'shutdown',
            phase: name,
            durationMs: Math.round(performance.now() - phaseStarted)
          },
          'Pre-close phase settled'
        );
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    for (const close of streams) close();
    clearInterval(dispatcher);
    if (channelOutboundTick) clearInterval(channelOutboundTick);
    if (channelReconcileTick) clearInterval(channelReconcileTick);
    if (knowledgePollTick) clearInterval(knowledgePollTick);
    if (traceArchiveTick) clearInterval(traceArchiveTick);
    // Shutdown convergence: stop accepting kicks, abort and await work owned
    // by this process, then converge collaboration projections once more.
    // Durable unfinished leases recover in the next worker; shutdown must not
    // claim new outbox work merely to empty the queue.
    pumpClosing = true;
    await settlePhase('agent-dispatch', Promise.all([service.quiesce(), pumpSettled]));
    try {
      await settlePhase('collaboration-reconcile', collaboration.reconcileAll());
    } catch (error) {
      monitor.record({
        layer: 'L3',
        level: 'error',
        component: 'agent-runtime',
        name: 'dispatch.shutdown_failed',
        message: error instanceof Error ? error.message : 'shutdown drain failed'
      });
    }
    app.log.info(
      {
        component: 'shutdown',
        durationMs: Math.round(performance.now() - preCloseStarted)
      },
      'Application pre-close settled'
    );
  });
  app.addHook('onClose', async () => {
    usageFlusher?.stop();
    if (cleanupTick) clearInterval(cleanupTick);
    mcpInputDecisions?.close();
    const cleanupDeadline = Date.now() + cleanupBudgetMs;
    const releaseOwner = async (
      owner: string,
      release: () => Promise<unknown> | unknown
    ): Promise<void> => {
      const ownerStarted = performance.now();
      const remaining = Math.max(1, cleanupDeadline - Date.now());
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          Promise.resolve().then(release),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`Resource owner ${owner} exceeded shutdown deadline`)),
              remaining
            );
          })
        ]);
        const durationMs = Math.round(performance.now() - ownerStarted);
        monitor.record({
          layer: 'L5',
          level: 'info',
          component: 'api',
          name: 'resource.cleanup_complete',
          message: `${owner} released in ${durationMs}ms`
        });
        app.log.info({ component: 'shutdown', owner, durationMs }, 'Resource owner released');
      } catch (error) {
        const durationMs = Math.round(performance.now() - ownerStarted);
        const message = error instanceof Error ? error.message : 'resource cleanup failed';
        monitor.record({
          layer: 'L5',
          level: 'error',
          component: 'api',
          name: 'resource.cleanup_failed',
          message: `${owner} after ${durationMs}ms: ${message}`
        });
        app.log.error(
          { component: 'shutdown', owner, durationMs, err: error },
          'Resource owner cleanup failed'
        );
        throw error;
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    // Borrowers drain before the infrastructure owners. One failed owner must
    // not skip the other releases or strand the database pool.
    const businessRelease = await Promise.allSettled([
      releaseOwner('personal-space-cleanup', () => cleanupPass),
      // Cordis disposal reports callback failures through its logger; await the
      // resource owner directly as well so shutdown failure remains observable.
      releaseOwner('automation', () => automation?.close()),
      releaseOwner('automation-fiber', () => automationFiber?.dispose()),
      releaseOwner('usage-metering', () => nonModelUsage?.close()),
      releaseOwner('installed-mcp', () => installedMcp?.close()),
      releaseOwner('plugin-platform', () => pluginPlatform?.close()),
      releaseOwner('office-runtime', async () => {
        if (officeRuntime) unregisterTrustedPluginExecutorInstance(officeRuntime.executor);
        await officeRuntime?.close();
      }),
      releaseOwner('office-compute-host', () => officeComputeHost?.dispose()),
      releaseOwner('team-space-fiber', () => teamSpaceFiber?.dispose()),
      releaseOwner('account-identity-fiber', () => accountIdentityFiber?.dispose()),
      releaseOwner('memory-fiber', () => memoryFiber?.dispose()),
      releaseOwner('memory-workbench-fiber', () => memoryWorkbenchFiber?.dispose())
    ]);
    const infrastructureRelease = await Promise.allSettled([
      releaseOwner('cordis-runtime', () => runtime.close()),
      releaseOwner('sandbox', () => sandbox?.close()),
      releaseOwner('redis', () => redisConnection?.close())
    ]);
    const poolRelease = await Promise.allSettled([
      releaseOwner('postgres-pool', () => pool?.end())
    ]);
    const failed = [...businessRelease, ...infrastructureRelease, ...poolRelease].filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (failed.length)
      throw new AggregateError(
        failed.map((result) => result.reason),
        'Resource cleanup failed'
      );
  });

  async function status(): Promise<SystemStatus> {
    const database = pool ? await databaseStatus(pool, dbSchema) : 'disabled';
    const memory = process.memoryUsage();
    return systemStatusSchema.parse({
      name: 'KeeCo',
      version: '0.1.0',
      profile: 'foundation',
      ui: devUi ? 'dev-proxy' : hasUI ? 'bundled' : 'not-imported',
      ready: database === 'ready' || database === 'disabled',
      startedAt,
      uptimeSeconds: (performance.now() - started) / 1000,
      nodeVersion: process.versions.node,
      cordisVersion: CORDIS_VERSION,
      instanceId: monitor.instanceId,
      memory: { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed },
      database,
      components: [
        {
          id: 'api',
          name: 'Platform API',
          state: 'active',
          description: 'HTTP / JSON · request identity · health'
        },
        {
          id: 'cordis',
          name: 'Cordis Runtime',
          state: 'active',
          description: 'Official Cordis · activation scope · cleanup'
        },
        {
          id: 'monitor',
          name: 'Runtime Monitor',
          state: 'active',
          description: 'Bounded diagnostics · SSE · L4 / L5'
        },
        {
          id: 'storage',
          name: 'PostgreSQL',
          state:
            database === 'ready' ? 'active' : database === 'disabled' ? 'disabled' : 'unavailable',
          description: 'Connection pool · forward-only migrations'
        },
        {
          id: 'harness',
          name: 'Native Harness',
          state: 'active',
          description: 'Run ledger · driver loop · local execution · recovery'
        },
        {
          id: 'model',
          name: 'Model Provider',
          state: databaseModelClient ? 'active' : provider ? 'active' : 'disabled',
          description: databaseModelClient
            ? 'Database catalog · authorized per-call resolution · sealed credentials'
            : provider
              ? `${provider.protocol} · ${provider.model} · YAML dev override`
              : 'Echo fallback · no provider configured'
        },
        {
          id: 'model-catalog',
          name: 'Model Catalog',
          state: modelCatalog ? 'active' : 'disabled',
          description: modelCatalog
            ? 'Database providers/models/routes/grants · masked write-only credentials'
            : pool
              ? 'Disabled: secrets.masterKey not configured'
              : 'No database configured'
        },
        {
          id: 'gateway-admin',
          name: 'Gateway Admin',
          state: gatewayKeys && usageLedger ? 'active' : 'disabled',
          description:
            gatewayKeys && usageLedger
              ? 'API key lifecycle · usage ledger queries · tenant-scoped'
              : 'No database configured'
        },
        {
          id: 'metering',
          name: 'Usage Metering',
          state: usageMeter ? 'active' : 'disabled',
          description: usageMeter
            ? 'Metered model calls · durable outbox · backoff replay'
            : 'No database configured'
        },
        {
          id: 'quota',
          name: 'Gateway Quota',
          state: 'active',
          description: redisConnection
            ? 'Redis fixed windows · multi-instance safe'
            : 'In-memory windows · single-process only (redis not configured)'
        },
        {
          id: 'plugin-platform',
          name: 'Plugin Platform',
          state: pluginPlatform ? 'active' : 'disabled',
          description: pluginPlatform
            ? 'Import metadata · lifecycle CAS · trusted-only activation'
            : 'No database configured'
        },
        {
          id: 'artifacts',
          name: 'Artifact Storage',
          state: artifacts ? 'active' : 'disabled',
          description: artifacts
            ? `Content-addressed blobs · idempotent upload · ${artifactBackendDescription(config.artifacts)}`
            : 'No database or artifacts backend configured'
        },
        {
          id: 'agent-platform',
          name: 'Agent Authoring',
          state: agentPlatform ? 'active' : 'disabled',
          description: agentPlatform
            ? 'Drafts CAS · editor view · revisions · admission/release lifecycle'
            : 'No database configured'
        },
        {
          id: 'workflow-authoring',
          name: 'Workflow Authoring',
          state: workflowAuthoring ? 'active' : 'disabled',
          description: workflowAuthoring
            ? 'Workflow drafts CAS · editor view · revision pins · agent binding'
            : 'No database configured'
        },
        {
          id: 'collaboration',
          name: 'Collaboration',
          state: 'active',
          description: 'Outer lifecycle · participants · messages · events'
        },
        {
          id: 'sandbox',
          name: 'Isolated Tool Host',
          state: sandbox ? 'active' : 'disabled',
          description: sandbox
            ? `${config.sandbox!.tools.length} tool(s) · isolation: ${config.sandbox!.isolation} · scrubbed env`
            : 'No out-of-process tools configured'
        },
        {
          id: 'imports',
          name: 'Ecosystem Imports',
          state: 'active',
          description: 'DSH / Skills / MCP · static inspection · ledger records'
        },
        {
          id: 'identity',
          name: 'Identity',
          state: identity ? 'active' : 'disabled',
          description: identity
            ? 'Session-cookie auth · PG users/sessions · login throttling'
            : 'No database configured · auth endpoints report unavailable'
        },
        {
          id: 'document',
          name: 'Document',
          state: documentHost ? 'active' : 'planned',
          description: documentHost
            ? 'Host callbacks /host/v1 · revisions · proposals · receipts · attachments'
            : 'Content / revisions · proposals · receipts'
        }
      ]
    });
  }

  try {
    await app.register(helmet, {
      // The Node origin is HTTP. Helmet's HTTPS-only defaults (HSTS and
      // upgrade-insecure-requests) make browsers rewrite LAN http://host:8080
      // module URLs to https and blank the SPA. A TLS edge may add them.
      strictTransportSecurity: false,
      contentSecurityPolicy: {
        directives: {
          styleSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
          fontSrc: ["'self'", 'data:', 'https://cdn.jsdelivr.net'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          workerSrc: ["'self'", 'blob:'],
          // Shiki compiles its bundled WebAssembly in a worker. This permits
          // WASM only; JavaScript eval remains forbidden in both profiles.
          scriptSrc: ["'self'", "'wasm-unsafe-eval'", ...(devUi ? ["'unsafe-inline'"] : [])],
          upgradeInsecureRequests: null,
          // Dev-proxy mode only: Vite's react-refresh preamble is an inline
          // script and the HMR client opens a WebSocket to the dev server.
          ...(devUi
            ? {
                connectSrc: ["'self'", `ws://${devUi.host}`, `wss://${devUi.host}`]
              }
            : {})
        }
      }
    });
    app.get('/health/live', async () => ({ status: 'alive' }));
    app.get('/health/ready', async (_request, reply) => {
      const current = await status();
      return reply
        .code(current.ready ? 200 : 503)
        .send({ ready: current.ready, database: current.database });
    });
    app.get('/api/v1/system', async (request) => {
      monitor.record({
        layer: 'L5',
        level: 'info',
        component: 'api',
        name: 'system.inspected',
        message: 'Platform status requested',
        requestId: request.id
      });
      return status();
    });
    app.get('/api/v1/monitor/events', async () => monitor.snapshot());
    if (accountParticipation) registerAccountContextRoutes(app, accountParticipation);
    if (teamSpaces) registerTeamSpaceRoutes(app, teamSpaces);
    registerRunRoutes(app, {
      service,
      store: runStore,
      scope,
      monitor,
      kickExecution,
      // E01: the run binds to the session principal — server-derived, never
      // accepted from the body. Trusted-local keeps the binding-free profile.
      principalOf: (request) =>
        request.sessionPrincipal ? httpExecutionPrincipal(request.sessionPrincipal, scope) : null
    });
    registerImportRoutes(app, {
      store: importStore,
      monitor,
      pluginPlatform,
      resolveActor: async (request) => {
        const principal = request.sessionPrincipal;
        if (!principal)
          throw new Error('Ecosystem register route reached without a session principal');
        return {
          tenantId: principal.user.tenantId,
          userId: principal.user.id,
          admin: await isCatalogAdmin(principal.user)
        };
      }
    });
    registerCollaborationRoutes(app, {
      service: collaboration,
      monitor,
      workspaceId: scope.workspaceId,
      ...(identity
        ? {
            revalidateSession: async (request: import('fastify').FastifyRequest) => {
              const token = readSessionToken(request.headers.cookie, config.identity.cookieName);
              const current =
                token && sessionGuard
                  ? await sessionGuard
                      .resolve(token, request.sessionPrincipal?.user.id)
                      .catch((error: unknown) => {
                        if (error instanceof ParticipationError) return null;
                        throw error;
                      })
                  : null;
              return (
                current !== null &&
                current.user.id === request.sessionPrincipal?.user.id &&
                current.user.tenantId === request.sessionPrincipal.user.tenantId
              );
            }
          }
        : {}),
      kickExecution,
      // E01: outer runs persist the session principal from the first durable
      // write; every continuation inherits it through the ledger.
      outerPrincipalOf: (request) =>
        outerRunPrincipalOf(
          request.sessionPrincipal ? httpExecutionPrincipal(request.sessionPrincipal, scope) : null
        )
    });
    // Legacy frontend REST read models (/api/self/v1/collaboration*); the
    // session guard is enforced inside the handlers when identity is active.
    registerCollaborationLegacyRoutes(app, {
      service: collaboration,
      monitor,
      guard: sessionGuard,
      workspaceId: scope.workspaceId
    });
    registerCollaborationRunPluginRoutes(app, {
      service: collaboration,
      ledger: runStore,
      workspaceId: scope.workspaceId,
      resolveActor: (request) => {
        const principal = request.sessionPrincipal;
        return principal ? { tenantId: principal.user.tenantId, userId: principal.user.id } : null;
      }
    });
    registerCollaborationObservationRoutes(app, collaborationObservations);
    registerCollaborationResourceRoutes(app, collaborationResources, resourceProjection);
    // Enterprise OAuth login flows: authorize redirects, code-for-token
    // callbacks, config readiness, email-OTP and forgot-password (honest
    // 503 until SMTP is composed). These are the login surface — they sit
    // outside the session guard by design.
    registerOAuthAuthRoutes(app, { pool: pool!, identity });
    // Tenant management — the center surface for tenant lifecycle,
    // governance configuration, and per-tenant quotas.
    if (pool) {
      registerTenantRoutes(app, {
        pool,
        authorize: async (actor, permission) =>
          hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission),
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? { tenantId: principal.user.tenantId, userId: principal.user.id }
            : null;
        }
      });
      // Self-service MaaS gateway: session-authenticated API key management,
      // model listing, and inference proxying through the dispatch client.
      registerSelfGatewayRoutes(app, {
        pool: pool!,
        keys: gatewayKeys,
        ...(pool ? { securityPolicies: new GatewaySecurityPolicyService(pool) } : {}),
        modelCall: sessionModelCall,
        listAuthorizedModels: async (tenantId) => {
          if (!catalogStore) return [];
          try {
            const models = await catalogStore.listModels(tenantId);
            return models.map((m) => ({ id: m.id, name: m.displayName ?? m.id }));
          } catch {
            return [];
          }
        },
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? { tenantId: principal.user.tenantId, userId: principal.user.id }
            : null;
        }
      });
      // API-key gateway: the OpenAI-compatible surface external coding agents
      // call with a Bearer gateway key. Same verified resolution underneath
      // as the self gateway; uncomposed protocol variants answer honest 503.
      registerGatewayRoutes(app, {
        keys: gatewayKeys,
        securityPolicies: new GatewaySecurityPolicyService(pool),
        modelCall: sessionModelCall,
        listAuthorizedModels: async (tenantId) => {
          if (!catalogStore) return [];
          try {
            const models = await catalogStore.listModels(tenantId);
            return models.map((m) => ({ id: m.id, name: m.displayName ?? m.id }));
          } catch {
            return [];
          }
        }
      });
      // Operations console: honest runtime projections from the ledger,
      // capacity envelope, and monitor diagnostics.
      if (pool) {
        registerOpsRoutes(app, {
          pool,
          authorize: async (actor, permission) =>
            hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission),
          resolveActor: (request) => {
            const principal = request.sessionPrincipal;
            return principal
              ? { tenantId: principal.user.tenantId, userId: principal.user.id }
              : null;
          }
        });
        // Runtime execution surfaces: agent executions and workflow executions.
        if (pool) {
          registerRuntimeExecRoutes(app, {
            pool,
            ledger: runStore,
            runs: service,
            workspaceId: scope.workspaceId,
            authorize: async (actor, permission) =>
              hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission),
            resolveActor: (request) => {
              const principal = request.sessionPrincipal;
              return principal
                ? { tenantId: principal.user.tenantId, userId: principal.user.id }
                : null;
            }
          });
          // Sandbox fleet operations: honest empty fleet (no adapter composed).
          registerSandboxRoutes(app, {
            authorize: async (actor, permission) =>
              hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission),
            resolveActor: (request) => {
              const principal = request.sessionPrincipal;
              return principal
                ? { tenantId: principal.user.tenantId, userId: principal.user.id }
                : null;
            }
          });
          // Agent conversations + model specs.
          if (pool) {
            registerAgentConvRoutes(app, {
              pool,
              resolveActor: (request) => {
                const principal = request.sessionPrincipal;
                return principal
                  ? { tenantId: principal.user.tenantId, userId: principal.user.id }
                  : null;
              }
            });
            // Long-tail: grants, protocol route graph, org import.
            if (pool) {
              registerLongtailRoutes(app, {
                pool,
                resolveActor: (request) => {
                  const principal = request.sessionPrincipal;
                  return principal
                    ? { tenantId: principal.user.tenantId, userId: principal.user.id }
                    : null;
                }
              });
            }
            // Tenant-surface mirrors of center endpoints.
            if (pool) {
              registerTenantMirrorRoutes(app, {
                pool,
                resolveActor: (request) => {
                  const principal = request.sessionPrincipal;
                  return principal
                    ? { tenantId: principal.user.tenantId, userId: principal.user.id }
                    : null;
                }
              });
            }
            // Admin surfaces: users, teams, quota, billing, audit, login events.
            if (pool) {
              registerAdminRoutes(app, {
                pool,
                identity,
                authorize: async (actor, permission) =>
                  hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission),
                resolveActor: (request) => {
                  const principal = request.sessionPrincipal;
                  return principal
                    ? { tenantId: principal.user.tenantId, userId: principal.user.id }
                    : null;
                }
              });
            }
            // Enterprise codes (D8 ToB entry): issue/revoke/list for
            // organization admins, public resolve, authenticated redeem.
            if (pool) {
              registerEnterpriseCodeRoutes(app, {
                codes: new EnterpriseCodeService({ pool }),
                authorize: async (actor, permission) =>
                  hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission),
                resolveActor: (request) => {
                  const principal = request.sessionPrincipal;
                  return principal
                    ? { tenantId: principal.user.tenantId, userId: principal.user.id }
                    : null;
                }
              });
            }
            // Residual batch: every remaining pending endpoint.
            if (pool) {
              registerResidualRoutes(app, {
                pool,
                ...(secretsBox
                  ? { orgSync: new OrgSyncService(pool, orgSnapshotLoader(pool, secretsBox)) }
                  : {}),
                ...(skills ? { skillImports: new SkillImportService(skills) } : {}),
                resolveActor: (request) => {
                  const principal = request.sessionPrincipal;
                  return principal
                    ? { tenantId: principal.user.tenantId, userId: principal.user.id }
                    : null;
                },
                authorize: async (actor, permission) =>
                  hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission),
                channelBindingIssuer:
                  options.channelBindingIssuer !== undefined
                    ? options.channelBindingIssuer
                    : channelBindingService
              });
            }
          }
        }
      }
    }
    registerAuthRoutes(app, {
      ...(accountIdentity ? { accounts: accountIdentity } : {}),
      ...(sessionGuard ? { resolveSession: sessionGuard.resolve } : {}),
      ...(personalSpaceCleanup ? { cleanup: personalSpaceCleanup } : {}),
      ...(pool
        ? {
            preparePurge: async (tenantId: string) => {
              const personal = await pool.query(
                "SELECT 1 FROM identity_tenants WHERE id=$1 AND kind='personal'",
                [tenantId]
              );
              if (!personal.rowCount) return;
              const active = await pool.query<{ id: string }>(
                "SELECT id FROM agent_runs WHERE tenant_id=$1 AND status NOT IN ('succeeded','failed','canceled')",
                [tenantId]
              );
              for (const run of active.rows) await service.cancel(run.id);
            }
          }
        : {}),
      identity,
      cookie: { name: config.identity.cookieName, secure: config.identity.cookieSecure },
      hostname: config.server.host,
      monitor
    });
    // Database model catalog (P03): provider/model/route/grant CRUD, discovery
    // and protocol checks, self/MaaS surface, runtime preferences. The actor
    // is resolved only from the session principal set by the auth hook —
    // every catalog path sits behind a PROTECTED_API_PREFIXES entry.
    if (modelCatalog) {
      registerModelCatalogRoutes(app, {
        service: modelCatalog,
        revisions: modelPublicationRevisions,
        resolveActor: async (request): Promise<CatalogActor> => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error('Model catalog route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    // Legacy runtime-mode catalog projection consumed by the imported
    // frontend. The current native driver truthfully implements only the
    // adaptive ReAct loop; every other catalog mode remains unavailable.
    const runtimeModeReadinessFor = async (tenantId: string, userId: string) => {
      if (!modelCatalog)
        return nativeRuntimeModeReadiness(options.modelClient !== undefined || provider !== null);
      try {
        const models = await modelCatalog.listModelsForUser(
          { tenantId, userId, admin: false },
          'execution'
        );
        return nativeRuntimeModeReadiness(models.length > 0);
      } catch {
        return nativeRuntimeModeReadiness(false);
      }
    };
    registerRuntimeModeRoutes(app, {
      resolveReadiness: ({ tenantId, userId }) => runtimeModeReadinessFor(tenantId, userId)
    });
    // Browser RUM ingress (public by contract, bounded and non-identifying).
    registerTelemetryRoutes(app, { monitor });
    // P21a production wiring — the four legacy tag endpoints on the
    // official-Cordis tags plugin. The plugin owns lifecycle (close then
    // drain on dispose); the composition root contributes only the PG ports.
    // Permission judgments go through the same fail-closed tenant authority
    // as branding (list needs workspace.access, mutations
    // platform.catalog.manage); usage counts read real models rows and
    // disclose the agents source as unavailable until agent_catalog exists.
    let tags: TagsService | null = null;
    if (pool) {
      const tagsFiber: Fiber = runtime.context.plugin(
        createTagsPlugin({
          store: new PgTagStore(pool),
          audit: new PgTagsAuditWriter(pool),
          transactor: new PgTagsTransactor(pool),
          permission: {
            authorize: async (query) =>
              (await hasTenantPermission(
                { id: query.userId, tenantId: query.tenantId },
                query.permission
              ))
                ? 'allow'
                : 'deny'
          },
          usage: new PgTagUsageReader(pool)
        }),
        {}
      );
      await tagsFiber; // activation settled (or startup fails honestly)
      tags = runtime.context.tags.tags;
    }
    // P21b production wiring — WebSearch on the official-Cordis plugin. The
    // composition root contributes only ports: the PG policy store/audit, the
    // sealed provider-credential codec, the durable non-model usage metering
    // (P09 outbox) and the platform QuotaGuard as the rate authority.
    // Authorization maps search/fetch/workspace.access to workspace.access
    // and websearch.manage to the same-named directory permission, both
    // fail-closed through hasTenantPermission. Requires database plus
    // secrets.masterKey — otherwise the routes stay unregistered (404), with
    // no plaintext credential fallback.
    let websearch: WebSearchService | null = null;
    if (pool && secretsBox && nonModelUsage) {
      const websearchFiber: Fiber = runtime.context.plugin(
        createWebSearchPlugin({
          store: new PgPolicyStore(pool, dbSchema),
          audit: new PgWebSearchAudit(pool, dbSchema),
          credentials: new BoundCredentialCodec(secretsBox),
          usage: createWebSearchUsageAdapter(nonModelUsage.meter),
          rate: quotaGuard,
          authorization: {
            authorize: async (actor, operation) =>
              hasTenantPermission(
                { id: actor.subject.id, tenantId: actor.tenantId },
                operation === 'websearch.manage' ? 'websearch.manage' : 'workspace.access'
              )
          }
        }),
        {}
      );
      await websearchFiber; // activation settled (or startup fails honestly)
      websearch = runtime.context.websearch.service;
    }
    // P21e production wiring — capability conversion on the official-Cordis
    // plugin: PG store/transactor/audit plus the REAL cross-domain adapters
    // (artifacts sources, matter experience, collaboration starter/canceller/
    // receipts, catalog product writer, skills native builder). The pinned
    // construction agent and the native skill generator stay unbound until a
    // configuration authority exists, so those paths keep their honest
    // refusal instead of an echo. The plugin owns the recovery sweep and
    // lifecycle; without a database the routes stay unregistered (404).
    let conversion: ConversionService | null = null;
    if (pool) {
      const conversionFiber: Fiber = runtime.context.plugin(
        createConversionPlugin({
          store: new PgConversionStore(pool),
          transactor: new PgConversionTransactor(pool),
          audit: new PgConversionAuditWriter(pool),
          ...composeConversionPorts({
            artifacts,
            matter,
            agentLifecycle,
            agentPlatform: agentPlatformStore,
            skills,
            collaboration
          })
        }),
        conversionConfigSchema.parse({})
      );
      await conversionFiber; // activation settled (or startup fails honestly)
      conversion = runtime.context.conversion.conversion;
    }
    if (pool) {
      registerBrandingRoutes(app, {
        service: new BrandingService({
          store: new PgBrandingStore(pool),
          hostResolver: new PgBrandingHostResolver(pool),
          audit: new PgBrandingAuditWriter(pool),
          transactor: new PgBrandingTransactor(pool),
          permission: {
            authorize: async (query) =>
              (await hasTenantPermission(
                { id: query.userId, tenantId: query.tenantId },
                query.permission
              ))
                ? 'allow'
                : 'deny'
          }
        }),
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? {
                tenantId: principal.user.tenantId,
                userId: principal.user.id,
                ipAddress: request.ip,
                userAgent: request.headers['user-agent'] ?? ''
              }
            : null;
        }
      });
    }
    if (tags) {
      registerTagsRoutes(app, {
        service: tags,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? { tenantId: principal.user.tenantId, userId: principal.user.id }
            : null;
        }
      });
    }
    if (websearch) {
      registerWebSearchRoutes(app, {
        service: websearch,
        // Session profile: the guard-set principal. Gateway profile: a Bearer
        // gateway key verified against the database key store — bound service
        // accounts act as service subjects, personal keys as their user;
        // anything else fails closed into the module's 401.
        resolveActor: async (request, profile) => {
          if (profile === 'gateway') {
            const header = request.headers.authorization;
            const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
            if (token === '' || !gatewayKeys) return null;
            try {
              const key = await gatewayKeys.verify(token);
              const subject = key.serviceAccountId
                ? { kind: 'service' as const, id: key.serviceAccountId }
                : key.userId
                  ? { kind: 'user' as const, id: key.userId }
                  : null;
              return subject
                ? {
                    tenantId: key.tenantId,
                    workspaceId: config.runtime.workspaceId,
                    subject
                  }
                : null;
            } catch {
              return null;
            }
          }
          const principal = request.sessionPrincipal;
          if (!principal) return null;
          return {
            tenantId: principal.user.tenantId,
            workspaceId: config.runtime.workspaceId,
            subject: { kind: 'user' as const, id: principal.user.id }
          };
        }
      });
    }
    if (conversion) {
      registerConversionRoutes(app, {
        service: conversion,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? { tenantId: principal.user.tenantId, userId: principal.user.id }
            : null;
        },
        // Legacy runtime-scope gate: agent.manage from the directory,
        // fail-closed like every other tenant permission judgment.
        authorizeRuntime: async (actor) =>
          (await hasTenantPermission(
            { id: actor.userId, tenantId: actor.tenantId },
            'agent.manage'
          ))
            ? 'allow'
            : 'deny'
      });
    }
    // P01c C5 production wiring — the six legacy service-account governance
    // routes over the real C1 (identity ServiceAccountService) and C2
    // (GovernedGatewayKeyService on the official-Cordis host) services. The
    // host owns admission/drain lifecycle; every port — governed store/
    // transactor/audit, the service-account authority and the identity
    // permission port — is contributed here. Route gating is api.manage,
    // fail-closed through the resource authorization plane.
    let governedKeys: GovernedGatewayKeyService | null = null;
    if (pool && serviceAccounts && resourceAuthorization) {
      const governedFiber: Fiber = runtime.context.plugin({
        name: 'keeco-gateway-governed-keys',
        apply(ctx) {
          const host = new GovernedGatewayKeyServiceHost(ctx, {
            store: new PgGovernedKeyStore(pool),
            accounts: serviceAccounts.authority,
            permissions: createIdentityPermissionPort(resourceAuthorization),
            transactor: new PgGatewayKeyTransactor(pool),
            audit: new PgGatewayKeyAuditWriter()
          });
          governedKeys = host.governed;
          ctx.effect(() => () => host.release(), 'keeco-gateway-governed-keys');
        }
      });
      await governedFiber; // activation settled (or startup fails honestly)
    }
    if (governedKeys && serviceAccounts && gatewayKeys && resourceAuthorization) {
      registerServiceAccountRoutes(app, {
        accounts: serviceAccounts,
        governed: governedKeys,
        keys: gatewayKeys,
        authorization: resourceAuthorization,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? { tenantId: principal.user.tenantId, userId: principal.user.id }
            : null;
        }
      });
    }
    // P01b production wiring — the two legacy identity governance routes
    // (roles-governance read gated workspace.access, user role replacement
    // gated user.create) on the real permission authority, fail-closed.
    if (resourceAuthorization) {
      registerIdentityAuthorizationRoutes(app, {
        service: resourceAuthorization,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? { tenantId: principal.user.tenantId, userId: principal.user.id }
            : null;
        }
      });
    }
    // P25 production wiring — the standard package surface (imports,
    // installations and lifecycle) on the already-assembled
    // StandardPluginService (PG store, artifact plane, identity standard
    // authority, installed-MCP owner). The 'agent-skill' owner stays unbound
    // until composed, so that kind answers owner_unavailable — no in-process
    // execution or state-only success fallback.
    if (standardPlugins) {
      registerStandardPluginRoutes(app, {
        service: standardPlugins,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? {
                tenantId: principal.user.tenantId,
                subjectId: principal.user.id,
                subjectKind: 'user' as const
              }
            : null;
        }
      });
    }
    // P25b production A2A assembly (inbound half): the official protocol
    // plugin via defineA2AProductionPlugin — card source over the real
    // installed-release chain, per-operation session authentication with the
    // Origin gate, and machine bearers through the P01c authority over the
    // real key store + service-account facts (the governed key service
    // records rotation-link refusals). Outbound peer credentials fail closed
    // until a credential vault and its management authority are composed.
    // The node HTTP bridge serves /a2a/:agent/(card.json|jsonrpc) raw: the
    // protocol authenticates inside, so these paths deliberately sit OUTSIDE
    // the session guard. baseUrl derives from the local server bind
    // (single-port profile); a public deployment overrides it with an
    // explicit origin.
    if (identity && agentLifecycle && pool) {
      const a2aPeerApprovals = new PgA2APeerApprovalStore(pool);
      // P25b closeout — the outbound credential domain: sealed through the
      // existing SecretsBox into the dedicated vault table, managed through
      // the narrow per-subject authority gated by the 0055 a2a.manage
      // directory code. Deliberately independent of the inbound
      // gateway_api_keys table (irreversible token hashes can never yield an
      // outbound remote-peer secret). Without secrets or the authorization
      // plane the management surface stays unregistered and outbound
      // credential resolution fails closed.
      const a2aPeerCredentials =
        secretsBox && resourceAuthorization
          ? defineSecretsBoxPeerCredentials({
              vault: new PgA2APeerCredentialVault(pool),
              box: secretsBox,
              peerApprovals: a2aPeerApprovals,
              authority: {
                authorizeCredentialManagement: async ({ subject, scope: subjectScope }) => {
                  const allowed = await hasTenantPermission(
                    { id: subject.id, tenantId: subjectScope.tenantId },
                    'a2a.manage'
                  );
                  return allowed
                    ? { allowed: true }
                    : { allowed: false, reason: 'a2a.manage permission is required' };
                }
              },
              scope
            })
          : null;
      const machine =
        gatewayKeys && serviceAccounts
          ? {
              authority: createMachineCredentialAuthority({
                keys: gatewayKeys,
                accounts: serviceAccounts.authority,
                ...(governedKeys ? { governed: governedKeys } : {})
              })
            }
          : undefined;
      const a2aFiber: Fiber = runtime.context.plugin(
        defineA2AProductionPlugin(
          {
            identity,
            lifecycle: agentLifecycle,
            runService: service,
            runStore,
            protocolStore: new PgA2AProtocolStore(pool),
            peerApprovals: a2aPeerApprovals,
            scope,
            ...(machine ? { machine } : {}),
            ...(a2aPeerCredentials ? { unsealPeerCredential: a2aPeerCredentials.unseal } : {})
          },
          {
            baseUrl: `http://${config.server.host}:${config.server.port}`,
            cookieName: config.identity.cookieName,
            kickExecution
          }
        )
      );
      await a2aFiber; // activation settled (or startup fails honestly)
      // The initial card projection loads in the background: with the
      // database configured but unreachable, liveness stays up and readiness
      // reports the database (the foundation contract) — the projection
      // stays empty and the surface fail-closed until a restart reconnects.
      // Observing here keeps the rejection from becoming unhandled.
      void runtime.context.a2aProtocol.started.catch(() => {
        monitor.record({
          layer: 'L5',
          level: 'error',
          component: 'a2a',
          name: 'inbound.start.failed',
          message: 'A2A inbound card projection failed to load; surface stays fail-closed'
        });
      });
      const a2aHandler = createA2AHttpHandler({
        inbound: runtime.context.a2aProtocol.inbound,
        authorization: runtime.context.a2aProtocol.authorization
      });
      app.route({
        method: ['GET', 'POST'],
        url: '/a2a/*',
        onRequest: (request, reply) => {
          // Raw hand-off before body parsing: the bridge owns the socket.
          reply.hijack();
          a2aHandler(request.raw, reply.raw);
        },
        handler: () => undefined
      });
      // P25b closeout — the peer approval / sealed credential management
      // surface (a2a.manage gated; see a2a-peers.ts).
      if (a2aPeerCredentials) {
        registerA2APeersRoutes(app, {
          peerApprovals: a2aPeerApprovals,
          credentials: a2aPeerCredentials,
          scope,
          authorize: (actor) =>
            hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, 'a2a.manage'),
          resolveActor: (request) => {
            const principal = request.sessionPrincipal;
            return principal
              ? { tenantId: principal.user.tenantId, userId: principal.user.id }
              : null;
          }
        });
      }
    }
    // Plugin Market slice 1 — the legacy source-policy surface, ported from
    // the old Go pluginmarket module. Registry: the default "community"
    // source until the hub adapters land with the later market slices;
    // policies persist per tenant with the legacy revision CAS. Without a
    // database the routes stay unregistered (honest 404).
    if (pool) {
      registerPluginMarketRoutes(app, {
        service: new SourcePolicyService(new MarketSourceRegistry(), new PgSourcePolicyStore(pool)),
        authorize: (actor) =>
          hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, 'tenant.manage'),
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? { tenantId: principal.user.tenantId, userId: principal.user.id }
            : null;
        }
      });
      // Plugin Market one-shot port (legacy wire contracts): the offer/
      // policy/selection engine, the enterprise catalog + imports + install
      // plans, and the lifecycle surface (runtime-plane operations answer the
      // legacy nil-dependency codes until the execution plane is composed).
      const marketAuthorize =
        (permission: string) =>
        async (actor: { tenantId: string; userId: string }): Promise<boolean> =>
          hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission);
      const marketActor = (request: {
        sessionPrincipal?: { user: { tenantId: string; id: string } } | null;
      }): { tenantId: string; userId: string } | null => {
        const principal = request.sessionPrincipal;
        return principal ? { tenantId: principal.user.tenantId, userId: principal.user.id } : null;
      };
      registerPluginMarketCatalog(app, {
        pool,
        standard: standardPlugins,
        authorize: async (actor, permission) => marketAuthorize(permission)(actor),
        resolveActor: marketActor
      });
      registerPluginMarketOffers(app, {
        pool,
        authorize: async (actor, permission) => marketAuthorize(permission)(actor),
        resolveActor: marketActor
      });
      registerPluginMarketLifecycle(app, {
        pool,
        authorize: async (actor, permission) => marketAuthorize(permission)(actor),
        resolveActor: marketActor,
        standard: standardPlugins,
        isOwnedReady: (resourceId) => installedMcp?.isOwnedReady(resourceId) ?? false
      });
    }
    // Skill surface — unified /api/v1 convention (scope from auth, legacy
    // self paths as thin aliases). Personal ownership or directory permission
    // authorizes catalog access; private drafts always remain author-scoped.
    if (pool) {
      registerSkillRoutes(app, {
        service: skills,
        publications: skillPublications,
        authorize: authorizeSkill,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? { tenantId: principal.user.tenantId, userId: principal.user.id }
            : null;
        }
      });
    }
    // Enterprise authentication settings — unified /api/v1 convention; client
    // secrets sealed through the platform SecretsBox (previews only). The
    // test/sync/certificate operations answer honest unavailability until
    // provider adapters are composed.
    if (pool && secretsBox) {
      registerLoginHostRoutes(app, {
        pool,
        secrets: secretsBox,
        authorize: async (actor, permission) =>
          hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission),
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? { tenantId: principal.user.tenantId, userId: principal.user.id }
            : null;
        }
      });
      registerEnterpriseAuthRoutes(app, {
        pool,
        secrets: secretsBox,
        authorize: async (actor, permission) =>
          hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission),
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          return principal
            ? { tenantId: principal.user.tenantId, userId: principal.user.id }
            : null;
        }
      });
    }
    // Legacy agent-center reads expose only executable installed pins.
    if (agentPlatform && agentLifecycle) {
      registerAgentCenterRoutes(app, { service: agentPlatform, lifecycle: agentLifecycle });
    }
    // Automation uses owner-scoped persistence and the published native execution adapter.
    registerAutomationRoutes(app, {
      service: automation,
      resolveActor: (request) =>
        request.sessionPrincipal
          ? {
              tenantId: request.sessionPrincipal.user.tenantId,
              userId: request.sessionPrincipal.user.id
            }
          : null
    });
    if (pool) {
      registerCollaborationDefaultsRoutes(app, collaborationDefaults!);
      registerUsageStatisticsRoutes(app, pool);
      registerTraceRoutes(app, {
        pool,
        store: traceObjectStore,
        tenantId: config.runtime.tenantId,
        archive: config.traces.archive !== null,
        hotRetentionDays: config.traces.hotRetentionDays
      });
    }
    if (gatewayKeys && usageLedger) {
      registerGatewayAdminRoutes(app, {
        keys: gatewayKeys,
        usage: usageLedger,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error('Gateway admin route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    if (pluginPlatform) {
      registerPluginPlatformRoutes(app, {
        service: pluginPlatform,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error('Plugin platform route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    // Installed-MCP management (P25d, round 25): operator approval/revocation
    // of outbound connections and the elicitation decision surface. The
    // directory is the sole authority — every route judges mcp.approve per
    // request, fail-closed when the authorization plane is absent.
    if (installedMcp && installedMcpStore && mcpInputDecisions) {
      registerMcpAdminRoutes(app, {
        owner: installedMcp,
        store: installedMcpStore,
        decisions: mcpInputDecisions,
        workspaceId: config.runtime.workspaceId,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal) throw new Error('MCP admin route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id
          };
        },
        hasPermission: (actor, permission) =>
          hasTenantPermission({ id: actor.userId, tenantId: actor.tenantId }, permission)
      });
    }
    // Artifact storage (P13): any authenticated principal uploads/reads within
    // their own tenant — the tenant boundary is the isolation, no admin role.
    if (artifacts) {
      registerArtifactRoutes(app, {
        service: artifacts,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          if (!principal) throw new Error('Artifact route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id
          };
        }
      });
    }
    // Document Host callbacks (P14 batch 2): /host/v1 authorizes with the
    // sealed bearer host token, never with the session cookie.
    if (documentHost) {
      registerDocumentHostRoutes(app, documentHost);
    }
    // Plugin tool invocation (P14 batch 3 / Office HTTP): the first-party
    // Office installation is dispatched when the Document+artifact planes
    // exist; other installations stay 404; without Office the port is null
    // and the route answers the legacy bounded 503 plugin_tool_unavailable.
    registerPluginToolRoutes(app, {
      invoker: officeRuntime ? createOfficePluginToolInvoker(officeRuntime.service) : null
    });
    // Office render preview (and export) download: the frontend fetches
    // `/api/self/v1/agent-attachments/download` by the caller-named id the
    // Office service published onto DocumentHostAttachments. Missing plane
    // answers 503; other agent-attachment verbs stay unregistered.
    registerAgentAttachmentRoutes(app, { attachments: documentAttachments });
    // Notifications (P15 batch 1): owner-scoped list + mark-read; the legacy
    // module has no public create route (Create is an internal module port).
    if (notifications) {
      registerNotificationRoutes(app, {
        service: notifications,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          if (!principal) throw new Error('Notification route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id
          };
        }
      });
    }
    // ASR settings/preferences (P15 batch 4): tenant settings management
    // reuses the interim catalog-admin role mapping until the identity task
    // publishes a resource-operation authorization port.
    if (asr) {
      registerAsrRoutes(app, {
        service: asr,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal) throw new Error('ASR route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    if (memoryStores) {
      registerMemoryRoutes(app, {
        service: memoryStores,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal) throw new Error('Memory route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    if (coreMemory) {
      registerCoreMemoryRoutes(app, {
        service: coreMemory,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          if (!principal) throw new Error('Core memory route reached without a session principal');
          return { tenantId: principal.user.tenantId, userId: principal.user.id };
        }
      });
    }
    if (matter) {
      registerMatterRoutes(app, {
        service: matter,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          if (!principal) throw new Error('Matter route reached without a session principal');
          return { tenantId: principal.user.tenantId, userId: principal.user.id };
        }
      });
    }
    // Memory workbench: legacy module refused to build without a database, so
    // the surface stays unmounted in the no-database profile (honest 404).
    if (memoryWorkbench) {
      registerMemoryWorkbenchRoutes(app, {
        service: memoryWorkbench,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error('Memory workbench route reached without a session principal');
          return { tenantId: principal.user.tenantId, userId: principal.user.id };
        }
      });
    }
    // Knowledge bases: routes mount even without a database — the legacy nil
    // service answers 503 knowledge_unavailable rather than vanishing (honest
    // degradation). Interim P01 mapping: the content-manage permission comes
    // from the catalog-admin role set until the resource-operation port lands.
    registerKnowledgeRoutes(app, {
      service: knowledge,
      resolveActor: async (request) => {
        const principal = request.sessionPrincipal;
        if (!principal) throw new Error('Knowledge route reached without a session principal');
        return {
          tenantId: principal.user.tenantId,
          userId: principal.user.id,
          // 0052: the knowledge surface judges its own code now — the widening
          // grants workspace.content.manage to model_admin, keeping the
          // effective role set identical to the model.manage derivation.
          permissions: (await hasTenantPermission(principal.user, KNOWLEDGE_PERM_CONTENT_MANAGE))
            ? [KNOWLEDGE_PERM_CONTENT_MANAGE]
            : []
        };
      }
    });
    // Channel webhooks (P15 batch 3): registered even with an empty registry —
    // unknown providers answer 404 channel_not_registered before any decode
    // side effect, so route registration never widens the admitted set.
    registerChannelRoutes(app, {
      registry: channelRegistry,
      inbound: channelInbound,
      botLink: options.channelBotLink ?? null,
      requireAdmin: isCatalogAdmin,
      binder: options.channelBinder ?? channelBinder,
      bindingLimiter: channelAdmissionLimiter
    });
    // Channel Host callbacks: sealed bearer token surface, mounted only with a
    // configured host token key (same rule as the document Host surface). The
    // identity-side binder is the P01 gap — the binding branch answers the
    // legacy bounded 503 unavailable until it lands.
    if (config.channels) {
      registerChannelHostRoutes(app, {
        tokens: new ChannelHostTokenSigner(
          Buffer.from(config.channels.hostTokenKey, 'base64'),
          config.channels.hostTokenTtlMs
        ),
        inbound: channelInbound,
        binder: options.channelBinder ?? channelBinder,
        limiter: channelAdmissionLimiter
      });
    }
    // Agent authoring (P12a): same member-capability rule — any authenticated
    // principal authors within their own tenant.
    if (agentPlatform) {
      registerAgentPlatformRoutes(app, {
        service: agentPlatform,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error('Agent platform route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id
          };
        }
      });
    }
    if (agentLifecycle) {
      registerAgentLifecycleRoutes(app, {
        lifecycle: agentLifecycle,
        admission: agentAdmission,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error('Agent lifecycle route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id
          };
        }
      });
    }
    if (agentDebug && pool) {
      registerAgentDebugRoutes(app, {
        debug: agentDebug,
        pool,
        resolveActor: (request) => {
          const principal = request.sessionPrincipal;
          if (!principal) throw new Error('Agent debug route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id
          };
        }
      });
    }
    if (agentConstruction && ociStudio && nativeAgentBuild) {
      registerAgentConstructionRoutes(app, {
        construction: agentConstruction,
        ociStudio,
        nativeBuild: nativeAgentBuild,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error('Agent construction route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    if (runtimePackageDrafts) {
      registerAgentRuntimePackageRoutes(app, {
        drafts: runtimePackageDrafts,
        images: runtimePackageImages,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error('Agent runtime package route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    // Agent plugin catalog: project only active, currently owned standard MCP
    // bindings. Imported/installed-only rows and stale durable bindings remain
    // invisible, so selection never promises a plugin this process cannot call.
    if (agentPlatformStore) {
      registerAgentPluginRoutes(app, {
        catalog: agentPluginCatalog,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal) throw new Error('Agent plugin route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    registerCollaborationPluginRoutes(app, {
      catalog: agentPluginCatalog,
      workspaceId: config.runtime.workspaceId,
      resolveActor: (request) => {
        const principal = request.sessionPrincipal;
        return principal ? { tenantId: principal.user.tenantId, userId: principal.user.id } : null;
      }
    });
    if (pluginResolutions) {
      registerAgentPluginResolutionRoutes(app, {
        resolutions: pluginResolutions,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error('Agent plugin resolution route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    if (candidateConfigurations) {
      registerAgentCandidateConfigurationRoutes(app, {
        configurations: candidateConfigurations,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error(
              'Agent candidate configuration route reached without a session principal'
            );
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    if (nativeAgentBuild) registerAgentNativeBuildRoutes(app, nativeAgentBuild);
    if (candidateEvidence) {
      registerAgentCandidateEvidenceRoutes(app, {
        evidence: candidateEvidence,
        admission: agentAdmission,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error('Agent candidate evidence route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    if (installationConfiguration) {
      registerAgentInstallationConfigurationRoutes(app, {
        configuration: installationConfiguration,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal)
            throw new Error(
              'Agent installation configuration route reached without a session principal'
            );
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    // Workflow authoring (P12c): same member-capability rule; the
    // bound-workflow pair lives here because a bind must prove the target
    // workflow exists in the same tenant.
    if (workflowAuthoring && workflowLifecycle && workflowDebug && pool) {
      registerWorkflowRoutes(app, {
        service: workflowAuthoring,
        lifecycle: workflowLifecycle,
        debug: workflowDebug,
        authorizationMode: new WorkflowAuthorizationModeController(
          config.workflowRuntime.authorizationMode
        ),
        pool,
        resolveActor: async (request) => {
          const principal = request.sessionPrincipal;
          if (!principal) throw new Error('Workflow route reached without a session principal');
          return {
            tenantId: principal.user.tenantId,
            userId: principal.user.id,
            admin: await isCatalogAdmin(principal.user)
          };
        }
      });
    }
    // Legacy frontend collaboration WebSockets: only the two old subprotocols
    // are accepted; anything else fails the upgrade. The plugin attaches its
    // router to a private, never-listening dispatch server because the real
    // server's upgrade event is arbitrated below — that is what keeps a Vite
    // HMR bridge and a websocket route from racing for the same socket.
    const wsDispatch = createServer();
    await app.register(websocket, {
      options: {
        server: wsDispatch,
        handleProtocols: (protocols: Set<string>) =>
          protocols.has(CHANNEL_PROTOCOL)
            ? CHANNEL_PROTOCOL
            : protocols.has(RUNTIME_PROTOCOL)
              ? RUNTIME_PROTOCOL
              : protocols.has(ASR_STREAM_PROTOCOL)
                ? ASR_STREAM_PROTOCOL
                : false
      },
      // A graceful WebSocket close waits for every browser to answer the close
      // handshake. During process shutdown that can hold Fastify's underlying
      // HTTP server open past the bounded shutdown deadline. Stop admission and
      // terminate the transport here; collaboration state is already durable
      // and reconnect/replay is the recovery contract.
      preClose(done) {
        const started = performance.now();
        for (const client of this.websocketServer.clients) client.terminate();
        this.websocketServer.close((error) => {
          this.log.info(
            {
              component: 'shutdown',
              phase: 'collaboration-websocket',
              durationMs: Math.round(performance.now() - started)
            },
            'Pre-close phase settled'
          );
          done(error);
        });
      }
    });
    registerCollaborationWebSockets(app, {
      service: collaboration,
      monitor,
      kickExecution,
      workspaceId: config.runtime.workspaceId,
      resolveRuntimeMode: async ({ tenantId, userId, selection }) =>
        tenantId && userId
          ? resolveNativeRuntimeMode(
              tenantId,
              userId,
              selection,
              await runtimeModeReadinessFor(tenantId, userId)
            )
          : null,
      ...(agentPlatform && agentLifecycle
        ? {
            resolveComposerAgents: async ({ tenantId }: { tenantId: string; userId: string }) => {
              const executable = await executableAgentIds(agentLifecycle, tenantId);
              return (await agentPlatform.listAgents(tenantId))
                .filter((agent) => executable.has(agent.id))
                .map((agent) => ({ id: agent.id, name: agent.name }));
            }
          }
        : {}),
      // Connection-lifetime session revocation (P01/P06): when identity is
      // active, established collaboration sockets re-validate periodically
      // and before every command. Trusted-local (no identity) keeps the
      // legacy ungated semantics.
      ...(sessionGuard
        ? {
            sessionRevalidation: {
              validate: (token: string, contextId?: string) =>
                sessionGuard
                  .resolve(token, contextId)
                  .then((live) => live !== null)
                  .catch((error: unknown) => {
                    if (error instanceof ParticipationError) return false;
                    throw error;
                  })
            }
          }
        : {})
    });
    // ASR streaming relay (P15 batch 4): one authenticated connection bridges
    // browser PCM audio to the tenant/user-configured upstream provider.
    if (asr) {
      registerAsrStreamRoute(app, {
        service: asr,
        resolveActor: async (request) => {
          const principal = request.raw.sessionPrincipal;
          // Trusted-local profile (no identity) falls back to the legacy
          // placeholder scope, same rule as the runtime channel.
          return {
            tenantId: principal?.user.tenantId ?? config.runtime.tenantId,
            userId: principal?.user.id ?? 'legacy-web',
            admin: principal ? await isCatalogAdmin(principal.user) : true
          };
        }
      });
    }
    const bridgeUpgrade = devUi ? createUpgradeBridge(devUi) : null;
    /** The subprotocols a client offered on the wire, split and trimmed. */
    const offeredProtocols = (header: string | string[] | undefined): string[] =>
      (Array.isArray(header) ? header.join(',') : (header ?? ''))
        .split(',')
        .map((entry) => entry.trim());
    const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
      if (isServicePath(request.url ?? '/')) {
        // ws upgrades protocol-less clients unconditionally (handleProtocols
        // only runs when the client offered one), so the legacy-subprotocol
        // requirement is enforced here, before the websocket router.
        const offered = offeredProtocols(request.headers['sec-websocket-protocol']);
        if (
          !offered.includes(CHANNEL_PROTOCOL) &&
          !offered.includes(RUNTIME_PROTOCOL) &&
          !offered.includes(ASR_STREAM_PROTOCOL)
        ) {
          socket.destroy();
          return;
        }
        // Session gate (S2): when identity is active the upgrade needs a
        // valid session cookie and a same-origin Origin header; rejected
        // sockets get a plain HTTP status before destruction.
        if (!sessionGuard) {
          wsDispatch.emit('upgrade', request, socket, head);
          return;
        }
        void sessionGuard
          .verifyUpgrade(request)
          .then((result) => {
            if (socket.destroyed) return;
            if ('principal' in result) {
              // Hand the verified principal (and its raw token, so the socket
              // layer can re-resolve the session for the connection's
              // lifetime) to the websocket router so legacy commands act as
              // the session user, not a claimed identity.
              request.sessionPrincipal = result.principal;
              request.sessionToken = result.sessionToken;
              wsDispatch.emit('upgrade', request, socket, head);
              return;
            }
            const statusText = result.status === 403 ? 'Forbidden' : 'Unauthorized';
            socket.write(`HTTP/1.1 ${result.status} ${statusText}\r\nConnection: close\r\n\r\n`);
            socket.destroy();
          })
          .catch(() => {
            if (!socket.destroyed) socket.destroy();
          });
      } else if (bridgeUpgrade) {
        bridgeUpgrade.handle(request, socket, head);
      } else {
        socket.destroy();
      }
    };
    app.server.on('upgrade', onUpgrade);
    app.addHook('preClose', async () => {
      const started = performance.now();
      app.server.off('upgrade', onUpgrade);
      await bridgeUpgrade?.close();
      app.log.info(
        {
          component: 'shutdown',
          phase: 'upgrade-router',
          durationMs: Math.round(performance.now() - started)
        },
        'Pre-close phase settled'
      );
    });
    if (!pool)
      monitor.record({
        layer: 'L3',
        level: 'warn',
        component: 'agent-runtime',
        name: 'store.memory_local',
        message: 'Run ledger is in-memory (no database configured): single local node only'
      });
    if (pool && !secretsBox)
      monitor.record({
        layer: 'L3',
        level: 'warn',
        component: 'model-gateway',
        name: 'catalog.disabled_no_secrets',
        message:
          'Database configured but secrets.masterKey is not: the model catalog surface and database model resolution are disabled'
      });
    if (config.models?.default && databaseModelClient)
      monitor.record({
        layer: 'L3',
        level: 'warn',
        component: 'model-gateway',
        name: 'model.yaml_override_ignored',
        message:
          'models.default is set but the database catalog is the model authority; the YAML block is ignored (dev override for catalog-less environments only)'
      });
    if (!databaseModelClient && !provider)
      monitor.record({
        layer: 'L3',
        level: 'warn',
        component: 'agent-runtime',
        name: 'model.echo_local',
        message:
          'No model provider configured: runs answer from the local echo adapter, which is not a model integration'
      });
    app.get('/api/v1/monitor/stream', (request, reply) => {
      if (streams.size >= 32 || monitor.subscriberCount >= 32)
        return reply.code(503).send({
          error: {
            code: 'STREAM_LIMIT',
            message: 'Monitor stream limit reached',
            requestId: request.id
          }
        });
      reply.hijack();
      reply.raw.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
        'x-request-id': request.id
      });
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      let closed = false;
      let unsubscribe: () => void = () => {};
      const close = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        unsubscribe();
        streams.delete(close);
        reply.raw.end();
      };
      const send = () => {
        if (closed) return;
        const snapshot = monitor.snapshot();
        // Each message replaces the diagnostic window. No claim of durable event replay.
        if (
          !reply.raw.write(
            `event: snapshot\nid: ${snapshot.cursor}\ndata: ${JSON.stringify(snapshot)}\n\n`
          )
        )
          close();
      };
      streams.add(close);
      unsubscribe = monitor.subscribe(send);
      reply.raw.on('close', close);
      send();
      if (!closed) {
        heartbeat = setInterval(() => {
          if (!reply.raw.write(': heartbeat\n\n')) close();
        }, 15000);
        heartbeat.unref();
      }
    });
    if (devUi) {
      registerDevUiProxy(app, devUi);
      monitor.record({
        layer: 'L5',
        level: 'info',
        component: 'api',
        name: 'ui.dev_proxy',
        message: `Serving the client dev server through the gateway (${devUi.host})`
      });
    } else if (hasUI)
      await app.register(staticFiles, {
        root: uiDirectory,
        dotfiles: 'deny',
        cacheControl: false,
        allowedPath: (_pathName, _root, request) => !isServicePath(request.url)
      });
    app.setNotFoundHandler((request, reply) => {
      const pathname = request.url.split('?')[0]!;
      const reserved = isServicePath(pathname) || /^\/assets(\/|$)/.test(pathname);
      const navigation =
        (request.method === 'GET' || request.method === 'HEAD') &&
        acceptsHtml(request.headers.accept);
      if (
        !devUi &&
        hasUI &&
        navigation &&
        !reserved &&
        !pathname.split('/').some((part) => part.includes('.'))
      ) {
        return reply.header('cache-control', 'no-store').sendFile('index.html');
      }
      return reply
        .code(404)
        .send({ error: { code: 'NOT_FOUND', message: 'Route not found', requestId: request.id } });
    });
    await app.ready();
    monitor.record({
      layer: 'L5',
      level: 'info',
      component: 'api',
      name: 'platform.ready',
      message: 'KeeCo foundation initialized'
    });
    return { app, monitor, runtime, mcpInputDecisions, installFirstPartyOffice };
  } catch (error) {
    await app.close();
    throw error;
  }
}
