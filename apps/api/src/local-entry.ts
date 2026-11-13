import { z } from 'zod';
import { ApplicationAgentAdapters } from './application-agent-adapters.js';
import { ClientPortError } from '@keeco/interaction-view';
import { AppWeaveApplicationHost, type AppWeaveToolchain } from './appweave-application-host.js';
import { KleinApplicationHost, type KleinToolchain } from './klein-application-host.js';
import { appPackageUploadSchema } from '@keeco/contracts';
import { externalAgentProviderSchema } from '@keeco/contracts';
import { ApplicationSkills } from './application-skills.js';
import { dataApplicationDriver } from '@keeco/plugins/composition';
import { documentApplicationDriver } from '@keeco/plugins/composition';
import { fileApplicationDriver } from '@keeco/plugins/composition';
import type { ApplicationComponentDriver } from '@keeco/app-store';
import { ApplicationHostExecution } from './application-host-execution.js';
import { ApplicationExecution } from './application-execution.js';
import { ApplicationEngineBridge } from './application-engine-bridge.js';
import {
  createApplicationHostCapabilities,
  applicationHostErrorCode
} from './application-host-capabilities.js';
import { SafeWebTransport, DNSAddressResolver } from '@keeco/websearch';
import type { ApplicationEngineCall } from './application-engine-bridge.js';
import { ApplicationSessionAuthority } from './application-session-authority.js';
import {
  ApplicationMcpRuntime,
  admitDeclarativeApplicationVersion,
  declarativeApplicationIssues
} from './application-mcp-runtime.js';
import {
  SqliteApplicationMcpApprovals,
  SqliteMcpIntentStore,
  createNodeProcessHost
} from '@keeco/protocol-mcp';
import { applicationConnectionAuthority } from './application-connection-authority.js';
import { ensureApplicationLoginHost } from './management-bootstrap.js';
import { tagsRegistration } from '@keeco/plugins';
import { selectApplicationStorage } from '@keeco/config';
import { registerManagementApplication } from './management-application.js';
import { managementStorage } from './storage/management-storage.js';
import type { LocalHostProofPurpose } from '@keeco/contracts/local-browser-access';
import { LocalBootstrapProofs } from './local-host-auth.js';
import {
  ManagementSessionService,
  SqliteHostManagementSessionStore,
  LocalOwnerManagementAuthority
} from '@keeco/identity';
import { managementRequestContext } from './management-credentials.js';
import { hostManagementAuthentication } from './host-management-authentication.js';
import { deliverTodoReminders, startTodoReminderPump } from '@keeco/plugins/builtin/personal-todos';
import { configurationDeprecations } from '@keeco/config';
import {
  externalSkillPackageAccess,
  ExternalSkillAppStoreSource,
  FEISHU_APP_REVISION,
  retainsFeishuConfiguration,
  type AppStoreHttpHost
} from '@keeco/plugins/composition';
import {
  localAppStoreSourceBindings,
  type InstalledApplicationSourceAdapter
} from './app-store-source-bindings.js';
import { localWhiteboardMaterial } from './local-whiteboard-material.js';
import { localWhiteboardAuthority } from './local-whiteboard-authority.js';
import { findNativeWhiteboardApplication } from '@keeco/plugins/composition';
import { localMeetingAudio, meetingSessionGuards } from './local-meeting-audio.js';
import { localMeetingAuthority } from './local-meeting-authority.js';
import { findNativeMeetingApplication } from '@keeco/plugins/composition';
import { isPersonalFileArtifact, createPersonalFileReadBoundary } from './local-file-ownership.js';
import { createLocalFileSessionAttachmentReader } from './local-file-session-attachments.js';
import { executionValueDigest } from '@keeco/agent-runtime';
import { createLocalFileModelInputValidator } from './local-file-model-input.js';
import { localFileMetadataBatch } from './local-file-metadata-batch.js';
import { localTodosAuthority } from './local-todos-authority.js';
import { localNotificationsAuthority } from './local-notifications-authority.js';
import { createNotificationsPlugin, notificationTools } from '@keeco/plugins/builtin/notifications';
import { notificationApplicationDriver } from '@keeco/plugins/composition';
import { applicationPermissionScope } from './application-permission-scope.js';
import { applicationInvocationScope } from './application-invocation-scope.js';
import {
  createPersonalTodosPlugin,
  personalTodoTools
} from '@keeco/plugins/builtin/personal-todos';
import { todoApplicationDriver } from '@keeco/plugins/composition';
import {
  AppStoreError,
  ApplicationError,
  AppPackageError,
  SqliteAppStoreCredentialReferences
} from '@keeco/app-store';
import { LocalAppStoreCredentialAuthority } from './app-store-credential-authority.js';
import { registerAppStoreCredentialRoutes } from './app-store-credential-routes.js';
import { LocalHttpApplicationExecution } from './app-store-http-execution.js';
import { registerApplicationPermissionRoutes } from './application-permissions.js';
import { createLocalGoalCalendarObserver, calendarDecisionGuard } from './local-goal-calendar.js';
import { localAgendaAuthority } from './local-agenda-authority.js';
import { localFeishuAgenda, feishuAgendaCapabilities } from './local-feishu-agenda.js';
import { installedFeishuPlatform } from './app-store-feishu-platform.js';
import { ModelDescriptorRevisionService } from '@keeco/model-gateway';
import { ModelAppStoreSource, findNativeAgendaApplication } from '@keeco/plugins/composition';
import { localModelStoreAuthority } from './model-store-authority.js';
import { registerModelStorePublication } from './model-store-publication.js';
import { externalArtifactCipher } from './app-store-external.js';
import { ExternalContentScanner } from '@keeco/app-store';
import { GenuiInteractions } from '@keeco/plugins/builtin/interactions';
import { createRemoteConnectionTargets } from './remote-connection-targets.js';
import { registerAppStoreRoutes } from './app-store.js';
import { registerApplicationRoutes } from './applications.js';
import {
  installedFeishuCalendarReads,
  installedFeishuCalendarAuthorization,
  registerInstalledFeishuCalendarRoutes
} from './app-store-feishu-calendars.js';
import {
  installedSystemCalendar,
  registerInstalledSystemCalendarRoutes
} from './app-store-system-calendar.js';
import { authMethodRegistration } from '@keeco/plugins/composition';
import { SqliteAuthorizationAuditStore } from '@keeco/identity';
import { SqliteEgressAuditStore } from '@keeco/connections';
import { migrateLocalConnectorCredentials } from './local-connector-migration.js';
import { memoryProjection } from '@keeco/plugins/builtin/memory';
import { agendaTools } from '@keeco/plugins/builtin/meeting-agenda';
import { PeerSessionBindingSchema } from '@keeco/contracts';
import { localPeerSessions } from './local-peer-sessions.js';
import {
  LocalCompanionGoalMigration,
  registerLocalCompanionGoals
} from './companion-local-goals.js';
import { CompanionResidencyError } from '@keeco/h2h';
import { LocalSessionHandoff } from './local-session-handoff.js';
import { SqliteSessionHandoff, readingPositionOf } from '@keeco/session';
import { sessionContentReferences } from './local-peer-sync-content.js';
import { LocalMemoryHandoff } from './local-memory-handoff.js';
import { LocalArtifactHandoff } from './local-artifact-handoff.js';
import { LocalRunContinuation } from './local-run-continuation.js';
import {
  readRemoteRunContinuationRef,
  remoteRunContinuationReference,
  readRemoteRunContinuation
} from '@keeco/agent-runtime';
import { LocalDocumentHandoff } from './local-document-handoff.js';
import { LocalPeerHandoff } from './local-peer-handoff.js';
import { LocalNativeRunningAgents } from './native-running-agents.js';
import { NativeRunningAgents } from '@keeco/plugins/builtin/external-agents';
import { RunningAgents, registerRunningAgentRoutes } from './running-agents.js';
import { localPeerMemorySync } from './local-peer-memory-sync.js';
import { isEntityId, newEntityId } from '@keeco/ids';
import { LocalPeerSyncContent } from './local-peer-sync-content.js';
import { createSessionMeetingTaskTools, prepareAttachmentInput } from '@keeco/execution-plane';
import { createMeetingTaskPort } from './meeting-task.js';
import { LocalPeerSync } from './local-peer-sync.js';
import { SqliteSyncReplicas } from '@keeco/session';
import {
  createPeerSyncPlugin,
  createPeerHandoffPlugin,
  type PeerFileAuthority
} from '@keeco/plugins/builtin/project-files';
import { createPeerConnectivityPlugin } from './local-peer-relay.js';
import {
  verifyConnectionInstance,
  ConnectorToolTarget,
  ConnectorToolPreparation,
  ConnectorConnectionInteractions,
  createConnectorRunAuthorityPlugin,
  SqliteApplicationPermissionDeclarations,
  type ApplicationPermissionScope,
  SqliteApplicationInvocation,
  createRunPrincipalReader,
  createCreatorNativeProvenanceReader,
  connectionToolPins,
  resolveSessionConnectors
} from '@keeco/execution-plane';
import { pluginKeyEnabled, runtimeManagementEntries } from '@keeco/plugins/composition';
import { SqliteDelegationCommands } from '@keeco/session';
import { LocalPeerDelegation } from './local-peer-delegation.js';
import {
  openRuntimePluginControls,
  registerRuntimePluginManagement
} from './runtime-plugin-management.js';
import { registerUIPluginState } from './ui-plugin-state.js';
import { memoryCallPlugin } from '@keeco/execution-plane';
import { localizedAssetField } from '@keeco/contracts';

import { assetLocalization } from '@keeco/contracts';
import { SandboxedGraphRuntime } from '@keeco/agent-runtime/graph';
import { createAuthoringPluginExecution } from '@keeco/execution-plane';

import { SqliteHighlights } from '@keeco/highlights';
import { modelRoutingStore, mountModelRouting } from './model-routing.js';
import { memoryChangeSourcePlugin } from './memory-changes.js';
import { registerHighlightsRoutes } from './highlights.js';
import { PersonalTodos, registerPersonalTodoRoutes } from './personal-todos.js';
import {
  PersonalContacts,
  createPersonalContactsPlugin,
  personalContactTools
} from '@keeco/plugins/builtin/directory';
import { registerPersonalContactRoutes } from './personal-contacts.js';
import { localDirectoryAuthority } from './app-store-directory-authority.js';
import { LocalDataApplicationAuthority } from './local-data-application-authority.js';
import { SqliteExternalAppContainers } from './app-store-external-containers.js';
import { localAppStoreInsights } from './app-store-insights.js';
import { appStoreUsageNavigation } from './app-store-usage-navigation.js';
import { createDataApplicationHost } from './app-store-data-host.js';
import { CompanionSettingsService, H2hService, companionPolicyReader } from '@keeco/h2h';
import { SqlitePersonalCompanion } from '@keeco/session';
import { registerPersonalCompanionRoutes } from './personal-companion.js';
import {
  PersistentCompanionSettings,
  registerCompanionSettingsRoutes,
  manualCompanionRuntime
} from './companion-settings.js';
import { NotificationService, SqliteNotificationStore } from '@keeco/notifications';
import { registerNotificationRoutes } from './notifications.js';
import { CompanionNotifications } from './companion-notifications.js';
import { SessionCommandPlugins } from './session-command-plugins.js';
import { createRequestedSessionCompaction } from './session-context-compaction.js';
import {
  ConnectedPeerSessions,
  RepositorySubmissions,
  repositorySubmissionsTable
} from '@keeco/connections';
import { createGoalModelBudgetResolver } from '@keeco/execution-plane';
import { automaticCodingContextStrategy } from '@keeco/execution-plane';
import {
  createWhiteboardPlugin,
  createSqliteWhiteboardStore,
  whiteboardTools
} from '@keeco/plugins/builtin/whiteboard';
import { effectiveRole } from '@keeco/plugins/builtin/sessions';
import { mountWhiteboards } from './whiteboards.js';
import { ProjectError } from '@keeco/plugins/builtin/sessions';
import {
  createLocalRepositoryClonesPlugin,
  createLocalRepositoryPushesPlugin,
  type RepositoryCloneRunner,
  type RepositoryPushTransportFactory
} from '@keeco/plugins/builtin/project-files';
import { registerRepositoryCloneRoutes } from './repository-clones.js';
import { ConnectorInvokeError } from '@keeco/connections';
import { externalAgentAuthorized, registerExternalAgentRoutes } from './external-agents.js';
import {
  GraphSessionCompositions,
  createSessionAgentResolver,
  createDebugRunQuota
} from '@keeco/execution-plane';
import { openLocalAuthoring } from './local-authoring.js';
import { projectContextContributor } from '@keeco/execution-plane';
import { localProjectContextSource } from './local-project-context.js';
import { connectedAuthoringModels } from './local-authoring-models.js';
import { openLocalStandardPlugins } from './local-standard-plugins.js';
import { localModelGovernance, localDataGateway } from './local-data-models.js';
import {
  createLocalSessionAutoCompaction,
  createLocalSessionMaintenanceSourceValidator,
  createLocalRunCompaction
} from './local-session-compaction.js';
import { AsrError } from '@keeco/asr';
import { CatalogSpeechModels } from './speech-models.js';
import { createApplicationBriefContext } from './application-brief-context.js';
import { synthesizeApplicationSpeech } from './application-host-speech.js';
import { registerSessionPluginRoutes } from './session-plugins.js';
import { openLocalSessionCapabilities } from './local-session-capabilities.js';
import {
  documentModelMediaReader,
  documentModelOutputWriter,
  createSessionMediaOperations
} from '@keeco/execution-plane';
import { createEmbeddingClient } from '@keeco/model-gateway';
import {
  officeEvidenceAuthorizer,
  officeRunEvidenceAuthorizer,
  officeCombinedStrategy
} from '@keeco/execution-plane';
import { createSqliteSessionApprovalPolicy } from './local-session-approval.js';
import { createSessionSteerDelivery } from '@keeco/execution-plane';
import {
  openLocalSkills,
  createLocalSkillService,
  createLocalSkillServices
} from './local-skills.js';
import { openLocalAgents } from './local-agents.js';
import { openLocalAutomation } from './local-automation.js';
import { createLocalGraphPort } from './local-graph.js';
import { openLocalWorkflowExecution } from './local-workflow-execution.js';
import { createAutomationCreatorPlugin, automationCreatorNativeTools } from '@keeco/automation';
import { openLocalMemory } from './local-memory.js';
import {
  createMemoryContextPlugin,
  memoryWriteContributor,
  createMemoryPlugin
} from '@keeco/plugins/builtin/memory';
import {
  nativeReferenceRequest,
  nativeCurrentRunContext,
  nativeSessionHistoryContext,
  createSqliteLedgerNativeRunResolver,
  coreMemoryInputGuard,
  SessionEvidenceReader,
  withCoreMemoryEvidence
} from '@keeco/execution-plane';
import { mountLocalDataChat, localDataArtifactRetainer } from './local-data-chat.js';
import {
  withDataHistoryEvidence,
  withDataMaintenanceEvidence
} from './local-data-history-evidence.js';
import { dataHistoryInputGuard } from './local-data-history-input.js';
import { officeHistoryInputGuard } from './local-office-history-input.js';
import { withOfficeHistoryEvidence } from './local-office-history-evidence.js';
import { createLocalOfficeMaintenanceAuthorizer } from './local-office-maintenance-evidence.js';
import { createLocalOfficeWorkingResourceContributor } from './local-office-working-context.js';
import { createLocalMemoryMaintenanceAuthorizer } from './local-memory-maintenance-evidence.js';
import {
  appStoreDataDependencies,
  hasDataSourceDependencies
} from './app-store-data-dependencies.js';
import type { DataProjectFilesPort } from './local-data-project-files.js';
import {
  isDataSelection,
  dataChatCapabilities,
  dataChatSchemas
} from '@keeco/plugins/builtin/data';
import { defineNativeTargetToolDefinitions } from '@keeco/execution-plane';
import type { SessionPluginSelection } from '@keeco/contracts';
import { bundledPluginCatalog } from './bundled-plugin-catalog.js';
import { withSessionExecutions } from './cordis-plugin-views.js';
import {
  resolveSessionPluginComposition,
  resolveSealedSessionModule
} from './cordis-session-binding.js';
import { sessionPluginComposition } from '@keeco/execution-plane';
import { createLocalPerformanceReader } from './local-performance.js';
import { LocalConnectedModels, isConnectedModel } from './local-connected-models.js';
import { registerHumanDecisionRoutes } from './human-decisions.js';
import { SqliteHumanDecisions } from '@keeco/plugin-platform';
import { localFileArtifacts } from './local-file-artifacts.js';
import { localDocumentsAuthority } from './local-documents-authority.js';
import { localFilesAuthority } from './local-files-authority.js';
import {
  findNativeSessionsApplication,
  findNativeProjectsApplication,
  findNativeDirectoryApplication
} from '@keeco/plugins/composition';
import { fileBuiltinTools } from '@keeco/plugins/builtin/files';
import { mountLocalInteraction } from './local-interaction.js';
import { mountSessionMeetings } from './session-meetings.js';
import { mountTencentMeetingConnection } from './tencent-meeting-connection.js';
import { mountFeishuConnection } from './feishu-connection.js';
import { mountMeetingAgenda } from './meeting-agenda.js';
import {
  createAgendaMeetingPort,
  createMeetingAgendaPlugin,
  createSqliteAgendaStore
} from '@keeco/plugins/builtin/meeting-agenda';
import {
  meetingProjection,
  createMeetingPlugin,
  createSqliteMeetingStore
} from '@keeco/plugins/builtin/meeting';
import { createSpeechPlugin } from '@keeco/plugins/builtin/speech';
import { mountLocalAsr } from './local-asr.js';
import { officeBuiltinTools } from '@keeco/plugins/builtin/office';
import { mountLocalDocumentFiles } from './local-document-files.js';
import { createLocalOfficePublicationReview } from './local-office-publication-review.js';
import { mountLocalAgentAttachments } from './local-agent-attachments.js';
import { DocumentHostAttachments } from './document-attachments.js';
import { mountLocalBuiltinTools } from './local-builtin-tools.js';
import {
  createNativeAgentCatalogPlugin,
  createCodexCordisPlugin,
  projectExternalActivity,
  createClaudeCordisPlugin,
  createOpenCodeCordisPlugin,
  createDesktopAgentCordisPlugin,
  DesktopExternalAgentDiscovery,
  DesktopExternalAgentSetup,
  openExternalAgentStore
} from '@keeco/plugins/builtin/external-agents';
import { permissionSource } from '@keeco/plugins/builtin';
import { createSessionMeetingEvidenceReader } from '@keeco/execution-plane';
import { registerRunRoutes } from './runs.js';
import {
  localSessionOfficeTool,
  createSqliteSessionOfficeAuthorizer
} from './local-session-office.js';
import { registerLocalProductRoutes, LOCAL_UNAVAILABLE_FEATURES } from './local-product-routes.js';
import { registerRuntimeModeRoutes, nativeRuntimeModeReadiness } from './runtime-modes.js';
import { registerProjectRoutes } from './projects.js';
import { projectApplicationGuardOf } from './project-application-policy.js';
import { appStoreApplicationPolicy } from './app-store-application-policy.js';
import { registerUserTerminalRoutes } from './user-terminals.js';
import { createUserTerminalPlugin, UserTerminalError } from '@keeco/plugins/builtin/user-terminal';
import { homedir as terminalHomeDirectory } from 'node:os';
import { LocalFolderRunLedger, originalFolderWrite } from './local-folder-write-recovery.js';
import { createLocalProjectFoldersPlugin } from '@keeco/plugins/builtin/projects';
import { registerCapabilityPermissionRoutes } from './capability-permissions.js';
import {
  WorkManagement,
  SqliteWorkManagementReader,
  workManagementToolsFor
} from '@keeco/plugins/builtin/work-management';
import { SqliteProjects, SessionTitles, firstInputTextOf } from '@keeco/plugins/builtin/sessions';
import {
  CapabilityPermissions,
  applicationDomain,
  SqliteCapabilityPermissionStorage,
  NativeAgentTools,
  createRunToolApprovalPolicy
} from '@keeco/execution-plane';
import { SqliteRunToolApprovalPort } from '@keeco/plugin-platform';
import { createExternalFileApproval } from './external-agent-approvals.js';
import { createExternalMemoryBroker } from './external-agent-memory.js';
import { registerExternalProjectRoutes } from './external-projects.js';
import { ExternalProjectGrants } from '@keeco/plugins/builtin/external-agents';
import { registerModelCatalogRoutes } from './model-catalog.js';
import {
  createAssemblyModelCapacity,
  resolveNativeBinding,
  validateNativeBinding,
  ModelCatalogService,
  ProviderProbe,
  PersonalLocalModelAccessPolicy
} from '@keeco/model-gateway';
import { registerSessionEventRoutes } from './session-events.js';
import { registerSessionFeedbackRoutes } from './session-feedback.js';
import { SqliteReplyFeedbackStore } from './feedback-store.js';
import { hydrateSessionItems } from './session-item-hydration.js';
import { SessionEventReader, SessionItemProjection } from '@keeco/plugins/builtin/sessions';
import { SessionModelMessages, SqliteSessionMessageEvidenceSource } from '@keeco/execution-plane';
import { ModuleResolver } from '@keeco/harness';
import {
  boundModelToAgentOptions,
  catalogInvocationResolver,
  catalogRouteRegistration,
  createGovernedDispatchModelClient,
  createPersonalLocalModelClient,
  modelAuthorityOf
} from '@keeco/execution-plane';
import {
  createConnectionsPlugin,
  createHostNetworkPlugin,
  createDeviceDiscoveryPlugin,
  createMdnsDeviceDiscoveryDriver,
  createPeerConnectionsPlugin,
  createPeerAdvertisement,
  createEgressPlugin,
  createHostFactsPlugin,
  createDeviceCodeAuthMethod,
  createOAuthPkceAuthMethod,
  createSecretInputAuthMethod,
  createMcpAuthMethod,
  createCliAuthMethod,
  createConnectionsToolsPlugin,
  createHttpRemoteInvokeChannel,
  createHttpRemoteConnectionIndex,
  SqliteConnectionCoreStore,
  personalHostFacts,
  connectionsProjection
} from '@keeco/plugins/builtin/connections';
import { createFeishuConnectionPlugin } from '@keeco/plugins/builtin/connections/feishu';
import {
  createFeishuProviderManifestPlugin,
  createFeishuAppAuthMethod
} from '@keeco/plugins/builtin/connectors/feishu';
import { createGithubProviderPlugin } from '@keeco/plugins/builtin/connectors/github';
import { createGiteeProviderPlugin } from '@keeco/plugins/builtin/connectors/gitee';
import { createHttpRequestProviderPlugin } from '@keeco/plugins/builtin/connectors/http-request';
import { createTencentMeetingProviderPlugin } from '@keeco/plugins/builtin/connectors/tencent-meeting';
import { createAuthorizationPortPlugin, createLocalOwnerPrincipalPlugin } from '@keeco/identity';
import type { Principal } from '@keeco/contracts';
import { registerConnectionsV1Routes } from './connections-v1.js';
import { createCredentialsPlugin, SqliteCredentialStore } from '@keeco/plugins/builtin/credentials';
import { registerConnectorRoutes } from './connectors.js';
import { fileURLToPath } from 'node:url';
import { delimiter, dirname, join, resolve as resolvePath } from 'node:path';
import { hostname, userInfo } from 'node:os';
import { existsSync } from 'node:fs';
import process from 'node:process';
import { configPath, loadConfig, resolveCalendarProductApps, type AppConfig } from '@keeco/config';
import {
  ensurePersonalDataLayout,
  measurePersonalDataCapacity,
  resolvePersonalDataRoot,
  PERSONAL_DATA_CAPACITY_WARN_BYTES,
  PERSONAL_DATA_CAPACITY_WARN_RATIO,
  type PersonalDataLayout
} from '@keeco/storage/local';
import {
  DeviceSubjectAuthorizer,
  IdentityAuthorizationService,
  SqliteLocalOwnerStore,
  migrateLocalOwnerTables,
  SqliteAuthorityCeilingSource,
  SqliteCatalogOwnerResolver,
  SqliteDeviceAuthorizationStore,
  SqliteDeviceTrustStore,
  SqliteHandoffGovernance,
  SqliteIdentityAuditWriter,
  SqliteIdentityStore,
  SqliteIdentityTransactor,
  SqliteMaterialPolicy,
  SqliteRoleDirectoryStore,
  verifyPersistentIdentityCapability,
  DeviceTrustError,
  type AuthorityCeilingFacts,
  type DeviceEndpointPort
} from '@keeco/identity';
import { ProviderCredentialResolver, createMeteredModelClient } from '@keeco/model-gateway';
import type { CatalogOwnerResolver, ModelCatalogStore } from '@keeco/model-gateway';
import {
  ArtifactService,
  FsBlobStore,
  MaterialTransfer,
  ResumableMaterialTransfer,
  SqliteArtifactMetaStore,
  SqliteArtifactReferenceIndex,
  type ArtifactReferenceRetainer
} from '@keeco/artifacts';
import {
  AgentRunOrchestrator,
  createAgentRunSessionExecutionPort,
  createPersonalLocalBridgedRunRouter,
  createPersonalLocalExecutionPump,
  createPersonalLocalModelTarget,
  createPersonalLocalSessionLoop,
  createPersonalLocalSessionPreviewPort,
  createPersonalLocalSubmissionResolver,
  createSqliteRunFactsPort,
  recordSessionDecisions,
  createSessionModelReceiptProjector,
  governedModelRequestId,
  SessionResourceArtifactRetainer,
  SessionTitleGeneration,
  createGovernedAdHocModelCall,
  type PersonalLocalBridgedRunRouter,
  type PersonalLocalModelTargetOptions
} from '@keeco/execution-plane';
import { computeCostMicros, resolvePricingAt } from '@keeco/usage';
import type {
  ExecutionTarget,
  RunRecord,
  RunScope,
  ExecutionBindingAuthority
} from '@keeco/agent-runtime';
import {
  SqliteCompositionPublicationStore,
  type PersonalLocalModelCatalogServices,
  type PersonalLocalRunLedgerServices
} from '@keeco/plugins';
import { SessionPreviewHub } from '@keeco/plugins/builtin/sessions';
import { SqliteRunLedgerPort, createSqliteSessionPersistencePlugin } from '@keeco/plugin-platform';
import { SqliteBudgetReservations } from '@keeco/quota';
import type { SqliteDatabase } from '@keeco/storage/local';
import {
  SessionContextService,
  DelegationBudgetReconciler,
  DelegationBudgetRecovery,
  RemoteDelegationInitiator,
  RemoteDelegationService,
  SqliteAccountClaimStore,
  SqliteDelegationInboxStore,
  SqliteDelegationOutboxStore,
  SqliteDelegationUsageStore,
  SqliteHandoffStore,
  SqliteSessionResourceStore,
  SqliteSyncStateStore,
  SyncService,
  buildSyncDomains,
  createSyncRuntime,
  sqliteTimeParam,
  createDelegationActualBillRecorder,
  settleDelegationBudgetActual,
  type DelegationActualBillRecorder,
  type DelegationBudgetLedgerPort,
  type DelegationModelBillPort,
  type RemoteDelegationExecutionPort,
  type SessionExecutionPort,
  type SyncResourceKind,
  type SyncSelection,
  type SyncStatusViewer
} from '@keeco/session';
import type { LocalRuntimeCapability, LocalRuntimeStatus } from '@keeco/contracts';
import {
  SecretsAccess,
  SecretsError,
  TrustedHostIdentity,
  nodeSecretsCrypto,
  type HostMasterKeyProvider,
  type SecretsCrypto
} from '@keeco/secrets';
import { createLocalPlatformRuntime, type PlatformRuntime } from './runtime.js';
import { registerCordisAdmission } from './cordis-admission.js';
import {
  createLocalHttpApp,
  mountLocalArtifactRoutes,
  mountLocalSessionRoutes,
  type LocalActor
} from './app-core.js';
import {
  createSessionTitleDispatchGuard,
  sessionTitlePublicationOf,
  sessionTitleRenameOf,
  sessionTitleSourceSnapshotStatements,
  sessionApplicationDefinitions,
  sessionApplicationGuardOf,
  withSessionTitleDispatchRefusal
} from './session-application-policy.js';
import { registerSyncTransportRoutes } from './sync-transport.js';
import {
  SecretsAccessOutboundSealer,
  registerOutboundEnrollmentRoutes
} from './outbound-enrollment.js';
import {
  createDelegationTargetResolver,
  registerDelegationTransportRoutes,
  type DelegationTargetDirectory
} from './delegation-transport.js';
import { registerDelegationViewRoutes } from './delegation-view.js';
import { readSessionToken } from './session-auth.js';
import { createHostKeyProviderFromArgv } from './host-key-provider.js';
import { LocalMaintenanceSweep, pinLegacyOwnerDatabase } from './local-maintenance.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * Personal-local entrypoint (edge-cloud stage A, interfaces.md §6–§7).
 *
 * Thin by contract: it resolves the data layout, starts ONE composition
 * (platform + personal-local rows over the single SQLite owner), opens the
 * A02 identity store and the A03 data adapters that composition exposes, and
 * mounts the shared app-core HTTP base. It never imports app.ts, never builds
 * a PG-shaped service, and never fakes a capability: every domain the A1 slice
 * does not carry is reported `unavailable` with the reason that unlocks it.
 *
 * A2 swaps the run ports inside the composition (personal-local options) and
 * widens the mounted routes; this file's shape stays.
 */

export interface PersonalLocalRuntime {
  /** In-process authority for an embedding host; never exposed over HTTP. */
  issueLocalBootstrapProof(purpose?: LocalHostProofPurpose): string;
  readonly app: FastifyInstance;
  readonly runtime: PlatformRuntime;
  readonly layout: PersonalDataLayout;
  readonly owners: SqliteLocalOwnerStore;
  readonly publications: SqliteCompositionPublicationStore;
  /**
   * EC-05 selective sync / authority handoff / account claim (§9.1) plus the
   * C-batch transport routes mounted below. The assembly is the frozen part;
   * `syncStatus` is the A05 read-only view over the same stores.
   */
  readonly sync: SyncService;
  readonly syncStatus: SyncStatusViewer;
  /** Claim plan store (A03 sync domain `account-claim` v1) + executor. */
  readonly claims: SqliteAccountClaimStore;
  /**
   * First-cloud-claim decision faces (A02 slices 16/28, identity half): the
   * proof verifier and the one-call claim driver, composed over the SAME
   * merge ledger the connection transport exposes (`accountMerge`) — one
   * receipted merge chain, never two. The route-level three-call assembly
   * (§10 recipe: verifySameHuman → planAccountClaim → authorizeClaim) mounts
   * when A03's ClaimPreferencePort names the survivor; composing now fixes
   * the exact instances that slice consumes.
   */
  /**
   * A2 run ledger (present only under `admissionRuns`): the agent-runtime
   * domain over this owner, the real binding/admission ports' table base, and
   * the delegation execution seam. Acceptance drives run transitions through
   * `store` exactly like the ledger's own suites — the host adds no second
   * driver this slice.
   */
  readonly runs?: PersonalLocalRunLedgerServices;
  /**
   * EC-05a single-material transfer (§9.1): ArtifactService as the byte sink
   * (idempotency + digest contract), the reference index as retention, and
   * A02's SqliteMaterialPolicy as the source-authority gate (personal→
   * fixed-copy, organization→deny). Composed from the three real owners —
   * session-transfer/handoff consumers (A03/A04) call this service; nothing
   * here invents one.
   */
  readonly materials: MaterialTransfer;
  /**
   * Desktop host vault channel + secrets access (A05 startup protocol): the
   * --host-control argv provider, opened when the desktop supervisor launched
   * this process, plus A02's fail-closed facade over it. Absent on bare CLI
   * runs — the capability row then reports the domain honestly unavailable.
   * Later slices bind EXACTLY these instances: the A2 model slice pulls
   * `await secrets.box()` for ProviderCredentialResolver; A02's rotation slice
   * drives `hostKey.rotate` through the same channel. The ring is verified at
   * boot (fail-closed), and per-operation reads still fail closed on a keychain
   * that locks afterwards — this handle is the composition point, not a cache.
   */
  readonly hostKey?: LocalHostKeyChannel;
  readonly secrets?: SecretsAccess;
  /**
   * Trusted host identity (A02 slice 14's port, composed at this root
   * 2026-10-18): the deterministic hostId (`h1_`+64hex, derived from the
   * active master key — allocation is idempotent, no registry) and the
   * witness possession-proof primitives, over the SAME key ring `secrets`
   * reads. Lazy per call, rebuilt when a rotation changes the active keyId;
   * reads fail closed with the typed SecretsError codes. Absent on bare CLI
   * runs exactly like hostKey/secrets — a host without a key channel has no
   * identity. The hostId is an identifier, not a credential: presenting it
   * grants nothing, holding the key is proven by a witness.
   */
  readonly hostIdentity?: ProviderBackedHostIdentity;
  /**
   * EC-06a target side (§9.6), mounted only when the host provides the real
   * execution port (A04's AgentRun binding over this host's run ledger).
   * Absent ⇒ the transport routes are not mounted at all — never a fake
   * accept-and-reject surface.
   */
  readonly delegationTarget?: {
    readonly service: RemoteDelegationService;
    readonly inbox: SqliteDelegationInboxStore;
    /**
     * R16/R24 budget seam (A04 round 12): the ledger this host verifies
     * referenced orders against, plus the initiator-side recovery over the
     * SAME instance (one ledger, no second). The periodic two-beat
     * (recover + collectOrphans) joins the initiator slice's timer.
     */
    readonly budget: DelegationBudgetLedgerPort;
    readonly budgetRecovery: DelegationBudgetRecovery;
    stopRecovery(): void;
  };
  /**
   * Initiator composition root (A04 request 13 second half, user 03:53
   * priority): the durable delegation initiator over the SAME outbox the
   * target block owns — one seq allocator, one order ledger, the recovery
   * below is its crash window's convergence. LAZY singleton: the
   * `initiatorScope` label needs the singleton tenant, which exists only
   * after first bootstrap — before that the accessor answers null (no
   * tenant, no initiator, no orders; a driver calling earlier gets an
   * honest null, never a placeholder scope). Who drives `delegate()` is
   * the session-execution slice's call — this root only fixes the
   * instances that slice binds.
   */
  readonly delegationInitiator?: () => Promise<{
    readonly initiator: RemoteDelegationInitiator;
    readonly initiatorScope: string;
    readonly tenantId: string;
  } | null>;
  /**
   * A04 request-18 bridge composition (2026-10-18): the orchestrator over
   * this host's own harness bootstrap + SqliteRunLedgerPort, the run router
   * that claims sealed/bridge runs onto the bridge loop, and the host's
   * SINGLE preview hub — its publish side is the orchestrator's preview
   * port; the session read side consumes the same instance, never a second
   * channel. Absent on an A1 host (no run ledger). With no generation
   * mounted every run routes 'legacy'/'unrouted' honestly — the sealed-
   * publication mount is the composition slice, tracked separately.
   */
  readonly bridge?: {
    readonly orchestrator: AgentRunOrchestrator;
    readonly router: PersonalLocalBridgedRunRouter;
    readonly previewHub: SessionPreviewHub;
  };
  /**
   * S23 maintenance sweep: the composition that produces verified same-disk
   * snapshots, retains them, and reports the measured recovery point through
   * `GET /api/v1/system/local-runtime`. Exposed so acceptance can trigger a
   * pass deterministically (`sweepNow`) instead of waiting the 6h cadence;
   * `facts()` is the same snapshot the status route reads.
   */
  readonly maintenance: LocalMaintenanceSweep;
  /** Actual loopback port after listen (dynamic unless configured). */
  readonly port: number;
  close(): Promise<void>;
}

function assertPersonalLocalConfig(config: AppConfig): void {
  if (!config.personal)
    throw new Error(
      'personal.dataRoot is required: this config does not describe a personal-local entry'
    );
  if (!config.identity.localOrigin)
    throw new Error('identity.localOrigin is required for the local-host boundary');
}

/**
 * The singleton actor of a personal-local host. One documented cross-domain
 * read: the host has exactly one local owner whose scoped user is the actor.
 * Before the
 * first bootstrap there is no actor and every business route answers 401.
 */
function createLocalActorResolver(
  query: Pick<SqliteDatabase, 'query'>
): () => Promise<LocalActor | null> {
  return async () => {
    const result = await query.query(
      `SELECT u.id,u.tenant_id,h.owner_id FROM host_owners h
       JOIN identity_users u ON u.id=h.owner_user_id AND u.tenant_id=h.tenant_id AND u.status='active'
       JOIN identity_tenants t ON t.id=h.tenant_id AND t.status='active'
       WHERE h.singleton=1`,
      []
    );
    const row = result.rows[0];
    if (!row) return null;
    // The singleton pointer, not creation order among accounts, is authoritative.
    return {
      tenantId: String(row['tenant_id']),
      userId: String(row['id']),
      ownerId: String(row['owner_id'])
    };
  };
}

function localCapabilities(
  admissionRuns: boolean,
  secretsBootState: 'available' | 'not-configured',
  modelsBound: boolean,
  maintenance: { state: 'available' } | { state: 'unavailable'; reason: string }
): LocalRuntimeCapability[] {
  return [
    { domain: 'identity', state: 'available' },
    { domain: 'sessions', state: 'available' },
    { domain: 'artifacts', state: 'available' },
    // A2 model-target binding (user priority ④, 2026-10-18): `available`
    // means the composition resolved BOTH the host vault and the run ledger,
    // so the ledger's model calls dispatch through the catalog target — the
    // same boot-snapshot contract as the secrets row below. A keychain that
    // locks LATER fails closed per generate (the target re-resolves the
    // sealed credential on every call, never caching a token), and an empty
    // catalog refuses with the typed 'No authorized default model' — the row
    // describes composition, never a promise that any model is configured.
    // Without the vault the sealed credentials have no box to resolve
    // through; without admissionRuns there is no ledger to bind a target to.
    ...(modelsBound
      ? [{ domain: 'models', state: 'available' } as const]
      : [
          {
            domain: 'models',
            state: 'unavailable',
            reason: admissionRuns ? 'host-control-not-configured' : 'a2-slice-routes'
          } as const
        ]),
    // Boot-verified snapshot: `available` means the host vault channel
    // resolved a key ring during startup (first boot created it); a keychain
    // that locks LATER still fail-closes per secrets operation — this row
    // describes the startup contract, never a promise of runtime liveness.
    ...(secretsBootState === 'available'
      ? [{ domain: 'secrets', state: 'available' } as const]
      : [
          {
            domain: 'secrets',
            state: 'unavailable',
            reason: 'host-control-not-configured'
          } as const
        ]),
    // A2 (admissionRuns): submissions land in the REAL ledger — the honest
    // claim is that execution is owned and durable here, while model-target
    // binding (later slice) still bounds how far a run can progress.
    ...(admissionRuns
      ? [{ domain: 'execution', state: 'available' } as const]
      : [
          {
            domain: 'execution',
            state: 'unavailable',
            reason: 'execution_service_conflict'
          } as const
        ]),
    ...(admissionRuns
      ? [{ domain: 'approvals', state: 'available' } as const]
      : [{ domain: 'approvals', state: 'unavailable', reason: 'execution-pending' } as const]),
    ...(modelsBound
      ? [{ domain: 'composition', state: 'available' } as const]
      : [
          { domain: 'composition', state: 'unavailable', reason: 'a2-publication-binding' } as const
        ]),
    { domain: 'connectivity', state: 'available' },
    // S23: `available` means the sweep driver is running and its last pass
    // did not fail. It never promises that a recovery point exists — the
    // `maintenance` facts carry `lastRecoveryPointAt: null` honestly.
    { domain: 'maintenance', ...maintenance }
  ];
}

/**
 * The structural slice of the desktop host vault channel this entry consumes:
 * A02's neutral port plus the channel close. A05's HostKeyProvider satisfies
 * it without a cast (their own frozen claim), and tests fake it freely — the
 * class's private fields must not leak into the composition contract.
 */
export type LocalHostKeyChannel = HostMasterKeyProvider & {
  deferHeavyMaintenance?(): Promise<boolean>;
  userTerminalsAvailable?(): Promise<boolean>;
  resolveSystemProxy?: import('@keeco/contracts').HostNetworkResolver;
  close(): Promise<void>;
  chooseProjectDirectory?(): Promise<string | null>;
  openMeetingUrl?(
    url: string,
    meetingCode?: string
  ): Promise<import('@keeco/contracts').MeetingLaunchReceipt | void>;
  systemCalendar?: import('@keeco/contracts').SystemCalendarPort;
  companionNotificationsAvailable?(): Promise<boolean>;
  syncCompanionNotifications?(
    batch: import('@keeco/contracts').CompanionNotificationBatch
  ): Promise<import('@keeco/contracts').CompanionNotificationReceipt>;
  syncAgendaReminders?(
    batch: import('@keeco/contracts').AgendaReminderBatch
  ): Promise<import('@keeco/contracts').AgendaReminderReceipt>;
};

export interface PersonalLocalOptions {
  /** Pinned paths for isolated desktop acceptance; never populated from HTTP. */
  readonly kleinToolchain?: KleinToolchain;
  readonly appweaveToolchain?: AppWeaveToolchain;
  /** 宿主形态（§4.5 平台事实）：桌面缺省；移动宿主显式声明。 */
  readonly hostProfile?: 'desktop' | 'mobile';
  /** Trusted host's read-only protocol adapters (also isolates native profiles in acceptance). */
  nativeAgentLibrary?: import('@keeco/plugins/builtin/external-agents').DesktopExternalAgentLibrary;
  readonly feishuConnectionApi?: import('@keeco/plugins/builtin/connections/feishu').FeishuApi;
  /** Trusted host seam for isolated CLI acceptance, never populated from config or HTTP. */
  readonly agendaTencentCliDriver?: import('@keeco/plugins/builtin/meeting-agenda').TencentCliDriver;
  /** Trusted host adapter injection for isolated LAN acceptance; never read from config/HTTP. */
  readonly peerNetwork?: import('@keeco/connections').HostNetworkPort;
  readonly peerAdvertisement?: import('@keeco/connections').PeerAdvertisementPort;
  /** Isolated terminal acceptance home; trusted injection only, never configuration/HTTP. */
  userTerminalHome?: string;
  /** Programmatic host transport injection for isolated provider protocol acceptance. */
  repositoryCloneRunner?: RepositoryCloneRunner;
  /** Trusted integration-test seam, never populated from application configuration. */
  repositoryPushTransport?: RepositoryPushTransportFactory;
  repositoryHosting?: Partial<
    Record<
      import('@keeco/contracts').RepositoryProvider,
      import('@keeco/connections').RepositoryHostingOptions
    >
  >;
  speechModelDial?: typeof import('@keeco/asr').dialAliyunDashScopeAt;
  /**
   * Desktop host vault channel (A05 startup protocol): the provider built
   * from the --host-control/--host-control-handshake argv. Present ⇒ the boot
   * resolves the key ring through A02's fail-closed SecretsAccess — a broken
   * or locked vault aborts startup instead of degrading to a dev key, and a
   * first boot creates the key exactly once (host is the only writer).
   * Absent (bare CLI / CI) ⇒ the historical behavior, with the capability
   * row reporting the domain honestly unavailable.
   */
  readonly hostKey?: LocalHostKeyChannel;
  /**
   * P1 outbound enrollment wire tuning (2026-10-18): the routes that drive a
   * pairing consume/credential rotate at a TARGET host. The fetch is
   * injectable for the same reason every transport in this entry is — the
   * acceptance scripts pin origin/redirect behaviour without patching
   * globals. Defaults: global fetch, 15s per call, `redirect: 'error'`.
   */
  readonly outboundEnrollment?: {
    readonly fetchImpl?: typeof fetch;
    readonly timeoutMs?: number;
  };
  /**
   * UI static root override (A05 desktop protocol): the packaged host's own
   * <resources>/dist/client. Wins over the repo-relative default probe —
   * a packaged Electron bundle's renderer lives wherever its packager put
   * it, never at ../../dist/client from the compiled entry. Omitted ⇒ the
   * probe decides (built client if present, JSON-only otherwise); the
   * desktop launcher reports desktop_renderer_missing when NEITHER exists,
   * rather than serving an invented shell.
   */
  readonly staticRoot?: string;
  /**
   * EC-05b explicit subscription selection (S09, interfaces.md §9.1): the
   * exact resources this single-subscription host projects. Omitted kinds
   * stay unconstrained ("everything the principal can read"); `[]` selects
   * nothing. The choice authority is the host's user surface (A05 renders
   * it; project→workspace resolution happens there) — this entry only
   * forwards a decision already made. Changing a selection folds into the
   * domain's projection generation, so previously minted cursors are
   * invalidated and a fresh snapshot is required (by design, never a silent
   * re-use). Adapters refuse dimensions they cannot express (fail-closed).
   */
  readonly syncSelection?: Partial<Record<SyncResourceKind, SyncSelection>>;
  /**
   * A2 switch (A04 request 9, rounds 5/10/11 — the "组合换装"): mounts the
   * agent-runtime run ledger over this owner (real binding/admission ports,
   * `SqliteRunStore` schema with the one-live-root index) and composes the
   * delegation execution seam over it. With `delegationTarget` not given, the
   * target side then mounts with the REAL execution port — still one switch,
   * no fake surface: a host that stays A1 (default) keeps the honest
   * no-ledger refusals and a delegation-less 404. Model-target binding is a
   * later slice: submitted runs are durable ledger facts, pending until a
   * driver acts — never a fabricated result.
   */
  readonly admissionRuns?: boolean;
  /**
   * EC-06a target side (interfaces.md §9.6): present ⇒ this host accepts
   * remote delegation orders over `/api/v1/delegation-orders`. The execution
   * port is the host's real run-ledger binding (A04's
   * `createAgentRunDelegationExecution` over the composed AgentRunService) —
   * injected here precisely because A04 owns that composition diff; this
   * entry never fabricates one. `recoveryIntervalMs` schedules the
   * target-side periodic recover/converge pass (crash-window convergence is
   * the TARGET's duty); omitted ⇒ no timer, the host drives `service.recover`
   * itself. Until the 03b authorized-connection layer lands, the principal
   * resolver is the local session — remote initiators cannot reach it yet,
   * and the mount says so by staying host-injected.
   */
  readonly delegationTarget?: {
    readonly execution: RemoteDelegationExecutionPort;
    readonly retentionMs?: number;
    readonly recoveryIntervalMs?: number;
    /**
     * R16/R24 budget ledger (A04 round 12): injected by hosts that own a
     * shared ledger (the Pg target wires PgBudgetReservations). Omitted ⇒
     * this SQLite composition inserts A03's SqliteBudgetReservations over
     * the same owner database — directly, no adapter (the port is
     * structural over A03's reservation surfaces).
     */
    readonly budget?: DelegationBudgetLedgerPort;
  };
  /**
   * Initiator-side routing (A04 request 13 second half): the target
   * directory consulted PER DISPATCH, so endpoint moves and credential
   * rotation land on the next order — routing always follows the durable
   * row's targetScope, never a table captured at startup. No durable
   * delegation-targets store exists yet (the §9.6 connection domain is
   * the natural backing once it exposes endpoints); hosts inject the
   * directory they know. Absent ⇒ every target answers 'unreachable':
   * orders still land durably in the outbox and R01 reconcile retries
   * them once a directory exists — never a guessed default endpoint.
   */
  readonly delegationInitiator?: {
    readonly directory: DelegationTargetDirectory;
    /**
     * 03b trusted outbound credentials (user inspection 2026-10-18): the
     * per-target credential source this host holds enrollments for,
     * consulted LIVE per call — a rotated key lands on the next request, a
     * revoked or absent enrollment refuses LOCALLY with the typed
     * `delegation_credential_unavailable` (never 'unreachable', never a
     * doomed wire round trip). The host-level source (A02 slice: consume-path
     * enrollment persistence, rotation, revocation, local deletion) slots
     * here; absent keeps the documented credential-less composition — the
     * target's fail-closed judge decides — for same-process setups.
     */
    readonly credentials?: OutboundDelegationCredentialSource;
    /**
     * Enrollment endpoints (A04 ruling (b)): learned baseUrl for cloud
     * scopes, tenant-matched, preferred over static `personal.cloudOrigin`.
     * A02's enrollment store serves this and `credentials` from one record.
     */
    readonly enrollmentEndpoints?: OutboundEnrollmentEndpointSource;
    /** R15 renewal cap, enforced initiator-side (capped renewals never wire). */
    readonly renewalPolicy?: {
      readonly maxRenewals?: number;
      readonly maxLifetimeMs?: number;
    };
    readonly fetchImpl?: typeof fetch;
    /** Per-request transport timeout (default 30s). */
    readonly timeoutMs?: number;
  };
}

/**
 * The host's own delegation target directory (A04 request 13 second half —
 * the A02 endpoint registry consumed at composition). The routing rule, kept
 * here so it is pinnable without booting the whole host:
 *
 * - `device:<id>` → DeviceEndpointPort over the owner DB. endpointOf's total
 *   null contract (unpaired, blocked, every credential generation past its
 *   offline hard deadline, nothing learned) IS the unrouted verdict — never
 *   a guess. The tenant is the host's singleton tenant: the registry lives
 *   on this owner DB, so every device it knows belongs to it, and the
 *   transport's tenant scope-check (delegation_scope_mismatch) requires the
 *   endpoint tenant to equal the delegation row's own tenant.
 * - `cloud:<tenantId>` → the configured cloud origin (infrastructure YAML
 *   only, never a business credential). Absent config ⇒ honestly unrouted.
 *   The cloud's own credential kind arrives with the authorized-connection
 *   layer; a `credentials` source that knows no cloud enrollment refuses
 *   that scope locally rather than sending a doomed request.
 * - `local:<tenantId>` and anything unrecognized → unrouted. A local target
 *   is a local owner, never an HTTP hop; R01 reconcile holds the durable
 *   facts and retries later.
 *
 * Credentials (03b, user inspection 2026-10-18): when a `credentials` source
 * is composed, every routed endpoint carries the per-call provider — an
 * enrollment's live key rides as `Authorization: Bearer <deviceKey>` (the
 * target's deviceSubjects judge is the sole authority), and a scope with no
 * enrollment refuses LOCALLY with the typed
 * `delegation_credential_unavailable` instead of burning a wire round trip
 * to hear the 401 we already know is coming. Absent source keeps the
 * documented credential-less composition (same-process setups; the target's
 * fail-closed judge decides) — never a bypass.
 */
export interface HostDelegationDirectoryDeps {
  readonly fetchImpl?: typeof fetch;
  /** The endpoint registry this host already opened (its owner DB). */
  readonly endpoints: Pick<DeviceEndpointPort, 'endpointOf'>;
  /**
   * The host's singleton tenant, or null before first bootstrap — an actor
   * that does not exist yet honestly routes nowhere.
   */
  readonly resolveTenant: () => Promise<string | null>;
  /** Infrastructure YAML `personal.cloudOrigin`; absent ⇒ cloud scopes stay unrouted. */
  readonly cloudOrigin?: string;
  /**
   * 03b outbound enrollments: the per-target credentials this host HOLDS
   * (issued by each target at pairing-consume). Live per call by contract.
   */
  readonly credentials?: OutboundDelegationCredentialSource;
  /**
   * Enrollment endpoints for cloud scopes (A04 ruling (b)): learned baseUrl
   * with a tenant match beats `cloudOrigin`; mismatched or absent falls to
   * config — never a cross-tenant endpoint or credential.
   */
  readonly enrollmentEndpoints?: OutboundEnrollmentEndpointSource;
}

/**
 * The host's trusted outbound credential source (03b): the durable record of
 * "which deviceKey THIS host holds toward which target", as granted by that
 * target's pairing flow. Structural on purpose — A02's enrollment store (the
 * consume-path persistence twin) satisfies it without an import edge, and
 * tests compose real consume facts over it while that twin lands.
 *
 * Three answers, three honest meanings:
 * - `ok` — the enrolled key rides the next request as the Bearer credential.
 * - `unavailable` — an enrollment exists (or the store is unreadable) but no
 *   usable key: the transport refuses locally with the typed
 *   `delegation_credential_unavailable`, never 'unreachable' (connectivity
 *   is not the problem) and never a keyless request that would only collect
 *   the target's 401.
 * - `null` — no enrollment known for this scope at all: the endpoint
 *   resolves WITHOUT a credential (credential-less composition; the target's
 *   fail-closed judge decides) — reserved for topology the host deliberately
 *   does not enroll toward, never a silent fallback for a store failure.
 */
export interface OutboundDelegationCredentialSource {
  credentialFor(
    targetScope: string
  ): Promise<
    | { readonly kind: 'ok'; readonly deviceKey: string }
    | { readonly kind: 'unavailable'; readonly reason: string }
    | null
  >;
}

/**
 * The endpoint half of the same enrollments (A04 ruling on the executionScope
 * vocabulary, interfaces §10 eighth batch addendum): for a cloud scope the
 * LEARNED baseUrl of a tenant-matched outbound enrollment takes precedence
 * over static config `personal.cloudOrigin` — enrollment changes how this
 * host ARRIVES and how it AUTHENTICATES, never the scope's identity, so the
 * scope spelling stays `cloud:<tenantId>` (no `target:`/`peer:` kinds).
 * Credential attachment is orthogonal to kind: any routed endpoint may carry
 * a per-call provider when the credential source knows the scope.
 */
export interface OutboundEnrollmentEndpointSource {
  endpointFor(
    targetScope: string
  ): Promise<{ readonly baseUrl: string; readonly tenantId: string } | null>;
}

export function createHostDelegationDirectory(
  deps: HostDelegationDirectoryDeps
): DelegationTargetDirectory {
  const deviceScopePrefix = 'device:';
  const cloudScopePrefix = 'cloud:';
  const source = deps.credentials;
  return {
    async resolve(targetScope) {
      /**
       * Live per call: the transport asks before EVERY request, so rotation
       * lands on the next call and revocation refuses before bytes leave.
       * A null (no enrollment for this scope) maps to the typed local
       * refusal — a real remote target would only answer 401, and the
       * reason string is the honest, cheaper fact.
       */
      const credential =
        source === undefined
          ? undefined
          : {
              credential: async () =>
                (await source.credentialFor(targetScope)) ?? {
                  kind: 'unavailable' as const,
                  reason: 'no outbound enrollment toward this target'
                }
            };
      if (targetScope.startsWith(deviceScopePrefix)) {
        const enrolled = await deps.enrollmentEndpoints?.endpointFor(targetScope);
        if (enrolled) return { ...enrolled, ...(credential ? { credential } : {}) };
        const tenantId = await deps.resolveTenant();
        if (tenantId === null) return null; // pre-bootstrap: no tenant, honestly unrouted
        const endpoint = await deps.endpoints.endpointOf(
          targetScope.slice(deviceScopePrefix.length)
        );
        return endpoint === null
          ? null
          : { baseUrl: endpoint.baseUrl, tenantId, ...(credential ? { credential } : {}) };
      }
      // Qualified instance scopes never fall back to a global cloud origin or another issuer.
      const qualified = /^cloud:([a-f0-9-]{36}):([A-Za-z0-9_-]+)$/.exec(targetScope);
      if (qualified && !isEntityId(qualified[1]!)) throw new Error('connection_scope_invalid');
      if (qualified) {
        const enrolled = await deps.enrollmentEndpoints?.endpointFor(targetScope);
        if (!enrolled || enrolled.tenantId !== qualified[2]) return null;
        return {
          ...enrolled,
          ...(credential
            ? {
                credential: {
                  credential: async () => {
                    await verifyConnectionInstance(
                      { baseUrl: enrolled.baseUrl, instanceId: qualified[1]! },
                      deps.fetchImpl ?? fetch
                    );
                    return credential.credential();
                  }
                }
              }
            : {})
        };
      }
      if (targetScope.startsWith(cloudScopePrefix)) {
        // A04 ruling (b): outbound enrollment (tenant-matched) > config
        // cloudOrigin > null. A tenant-mismatched enrollment is not this
        // scope's enrollment — fall to config, never route or credential
        // across tenants (outbound-side twin of delegation_scope_mismatch).
        const scopeTenantId = targetScope.slice(cloudScopePrefix.length);
        // An empty tenant is not a cloud scope: `cloud:` names no tenant, so
        // there is nothing to route or authenticate toward. Never fall back to
        // the configured origin for it (the empty-tenant defect E-DIR pinned).
        if (scopeTenantId.length === 0 || scopeTenantId.includes(':')) return null;
        let baseUrl: string | undefined;
        let registrationTenantId: string | undefined;
        if (deps.enrollmentEndpoints !== undefined) {
          const enrolled = await deps.enrollmentEndpoints.endpointFor(targetScope);
          if (enrolled !== null) {
            registrationTenantId = enrolled.tenantId;
            if (enrolled.tenantId === scopeTenantId) {
              baseUrl = enrolled.baseUrl;
            }
          }
        }
        if (baseUrl === undefined) baseUrl = deps.cloudOrigin;
        if (baseUrl === undefined) return null;
        // A registration that names ANOTHER tenant is never credential-carried
        // (defense in depth, 2026-10-18 A04's defensive observation): the write
        // path already refuses to persist such a row (outbound-enrollment
        // enforces targetTenantId === scope tenant), so this only guards
        // migrated/externally written rows — but a mismatched row's key must
        // never ride a config-routed request toward `cloudOrigin` (a different
        // deployment could receive a credential it should not see). The target
        // would refuse with delegation_scope_mismatch anyway; withholding the
        // key keeps the refusal free of any bytes. `undefined` (no enrollment
        // row / no endpoint port) keeps the provider: the closure answers
        // `unavailable` locally when the source knows nothing.
        const tenantMatched =
          registrationTenantId === undefined || registrationTenantId === scopeTenantId;
        return {
          baseUrl,
          tenantId: scopeTenantId,
          ...(credential && tenantMatched ? { credential } : {})
        };
      }
      return null;
    }
  };
}

/**
 * Trusted host identity at the composition root (A02 slice 14's frozen port,
 * wired 2026-10-18 — the three-chain audit's real gap: the port existed with
 * zero composition consumers). The hostId and witness primitives read the
 * SAME host master-key ring `secrets` (SecretsAccess) reads — active slot
 * plus the rotation window's retired slots — so identity and encryption
 * always agree on which key is active.
 *
 * Lazy per call and cached by active keyId: a rotation that changes the
 * active slot rebuilds the identity on the next call (new key ⇒ new hostId,
 * deterministic derivation, no registry), and historical() keeps the retired
 * identities queryable through the window. Fail-closed exactly like
 * SecretsAccess: a provider that is not 'available' surfaces the typed
 * SecretsError — a host without its key has no identity, never a temporary
 * one.
 */
export interface ProviderBackedHostIdentity {
  /** The frozen port instance over the provider's CURRENT keyring. */
  resolve(): Promise<TrustedHostIdentity>;
  /** The active hostId only — an identifier for logs/status, never key material. */
  hostId(): Promise<string>;
}

export interface ProviderBackedHostIdentityOptions {
  /** Platform crypto capability; defaults to the Node barrel's installed default. */
  readonly crypto?: SecretsCrypto;
}

export function createProviderBackedHostIdentity(
  provider: HostMasterKeyProvider,
  options: ProviderBackedHostIdentityOptions = {}
): ProviderBackedHostIdentity {
  const crypto = options.crypto ?? nodeSecretsCrypto;
  let cache: { keyId: string; identity: TrustedHostIdentity } | undefined;
  const resolve = async (): Promise<TrustedHostIdentity> => {
    const state = await provider.state();
    if (state !== 'available') {
      const code =
        state === 'locked'
          ? 'secret_key_locked'
          : state === 'missing'
            ? 'secret_key_missing'
            : 'secret_key_unsupported';
      throw new SecretsError(
        code,
        `Host master key provider '${provider.id ?? 'host-master-key'}' is ${state}`
      );
    }
    const active = await provider.current();
    if (cache && cache.keyId === active.keyId) return cache.identity;
    // Keyring widening mirrors SecretsAccess.box(): retired slots join
    // previousMasterKeys so historical() identities stay queryable — the
    // encoded options handed to TrustedHostIdentity are the same shape the
    // box consumes, deduped by keyId (the port re-screens every material's
    // length and fail-closes on anything but 32 bytes).
    const retiredEncoded: string[] = [];
    const seen = new Set([active.keyId]);
    if (provider.retiredKeyIds) {
      for (const keyId of await provider.retiredKeyIds()) {
        if (seen.has(keyId)) continue;
        const material = await provider.historical(keyId);
        if (!material) continue;
        seen.add(keyId);
        retiredEncoded.push(crypto.base64Encode(material.key));
      }
    }
    const identity = new TrustedHostIdentity(
      {
        masterKey: crypto.base64Encode(active.key),
        previousMasterKeys: retiredEncoded
      },
      crypto
    );
    cache = { keyId: active.keyId, identity };
    return identity;
  };
  return {
    resolve,
    async hostId() {
      return (await resolve()).current().hostId;
    }
  };
}

/**
 * A04 request 17 (R21 账单桥, composed 2026-10-18): the composition-level
 * bridge between the personal-local model lane and the delegation usage
 * ledger — the one layer above both model-gateway and the sessions domain,
 * exactly where delegation-usage-actual's frozen seams declared it must
 * live. Two duties, both keyed on durable facts only:
 *
 * - `wrap` (threaded into createPersonalLocalModelTarget): every settled
 *   model call first meters through model-gateway's createMeteredModelClient
 *   (governedModelRequestId = the attempt's durable key), then the metered
 *   event is correlated — invocation.runId → inbox.findOrderByRun — and only
 *   a DELEGATED run with a sealed budgetReference produces an actual-bill
 *   fact. Unpriced ⇒ no fact (the seam's own honesty rule); own-session runs
 *   and reference-less orders meter nothing into the delegation ledger.
 * - `convergeBudgetActuals`: the terminal true-up beat over PENDING
 *   reservations. When the order's run reached a terminal state, the
 *   reservation settles with the REAL total read back from the usage ledger
 *   (settleDelegationBudgetActual — never caller numbers); when no actual
 *   fact ever arrived, the conservative end proof charges the FULL amount
 *   instead of guessing zero. Non-terminal runs are never touched (R16: no
 *   release on time alone).
 */
export interface PersonalLocalDelegationBillingOptions {
  readonly inbox: Pick<SqliteDelegationInboxStore, 'findOrderByRun' | 'getOrder'>;
  readonly usage: Pick<
    SqliteDelegationUsageStore,
    'record' | 'adjustmentFor' | 'markUnpriced' | 'hasUnpricedCalls'
  >;
  readonly budget: DelegationBudgetLedgerPort;
  readonly budgetRecovery: Pick<
    DelegationBudgetRecovery,
    'collectOrphans' | 'settleOnEndProof' | 'orphanBasis'
  >;
  /** Run-ledger read; A1 hosts answer null forever (every face no-ops). */
  readonly runs: {
    getRun(runId: string): Promise<RunRecord | null>;
    findDelegatedRun?(tenantId: string, orderKey: string): Promise<RunRecord | null>;
  };
  /** Live catalog accessor, resolved per call — absent ⇒ unpriced. */
  readonly catalog: () => ModelCatalogStore | null;
  readonly onError?: (message: string) => void;
}

export interface PersonalLocalDelegationBilling {
  /** The wrap handed to createPersonalLocalModelTarget (composition seam). */
  readonly wrap: NonNullable<PersonalLocalModelTargetOptions['wrap']>;
  /** Terminal true-up pass over pending reservations (idempotent). */
  convergeBudgetActuals(tenantId: string): Promise<void>;
}

export function createPersonalLocalDelegationBilling(
  options: PersonalLocalDelegationBillingOptions
): PersonalLocalDelegationBilling {
  // Per-tenant bill recorder: DelegationModelBillPort's subject carries no
  // tenant, so the composition closes it over the catalog read at bill time.
  const recorders = new Map<string, DelegationActualBillRecorder>();
  const billFor = (tenantId: string): DelegationActualBillRecorder => {
    const memo = recorders.get(tenantId);
    if (memo) return memo;
    const pricing: DelegationModelBillPort = {
      costMicrosFor: async (subject, counts) => {
        const catalog = options.catalog();
        if (!catalog) return null;
        const matches = await catalog.findModelsByIdentifier(tenantId, subject.modelId);
        const costs = await Promise.all(
          matches.map(async (model) =>
            computeCostMicros(resolvePricingAt(model.pricing, subject.at), {
              ...counts,
              totalTokens: counts.totalTokens ?? counts.promptTokens + counts.completionTokens
            })
          )
        );
        const first = costs.find((cost) => cost !== null);
        if (first === undefined) return null;
        // Divergent pricing under one identifier (legacy ids colliding) is
        // an integrity anomaly: stand UNPRICED — no fact — never pick a
        // winner between money numbers.
        const agree = costs.every(
          (cost) =>
            cost === null || (cost.currency === first.currency && cost.micros === first.micros)
        );
        return agree ? first.micros : null;
      }
    };
    const recorder = createDelegationActualBillRecorder({ usage: options.usage, pricing });
    recorders.set(tenantId, recorder);
    return recorder;
  };

  return {
    wrap: (inner, binding, _principal, request) => {
      const invocation = request.invocation;
      // Without the trusted invocation facts there is nothing to correlate a
      // bill to — return the client untouched, exactly as the seam rules.
      if (!invocation) return inner;
      return createMeteredModelClient(
        inner,
        {
          record: async (event, usageReported) => {
            const order = await options.inbox.findOrderByRun(event.tenantId, invocation.runId);
            if (order === null || order.budgetReference === null) return;
            const reference = order.budgetReference;
            const markUnpriced = () =>
              options.usage.markUnpriced(event.tenantId, reference, `usage:${event.requestId}`);
            if (!usageReported) return markUnpriced();
            const outcome = await billFor(event.tenantId)
              .recordCallBill({
                association: {
                  tenantId: event.tenantId,
                  budgetReference: reference,
                  orderKey: order.orderKey
                },
                requestId: event.requestId,
                subject: { modelId: event.modelId, at: new Date() },
                counts: event.usage
              })
              .catch(async (error: unknown) => {
                // Pricing can fail independently after another attempt has already been billed.
                await markUnpriced();
                throw error;
              });
            if (outcome.outcome === 'unpriced') await markUnpriced();
            if (outcome.outcome === 'conflict') {
              options.onError?.(
                `delegation bill conflict for request ${event.requestId} under ${order.budgetReference}`
              );
            }
          }
        },
        {
          tenantId: invocation.principal.tenantId,
          requestId: governedModelRequestId(request),
          modelCatalogId: binding.model.id,
          modelId: binding.model.modelId,
          routeId: binding.route.id,
          providerId: binding.provider.id,
          protocol: binding.route.protocol
        },
        { onError: options.onError }
      );
    },
    async convergeBudgetActuals(tenantId) {
      const orphans = await options.budgetRecovery.collectOrphans(50);
      for (const report of orphans) {
        // This pass serves the host's own tenant only — other tenants'
        // reservations stay pending for their own hosts' passes.
        if (report.tenantId !== tenantId) continue;
        // requestId carries the order key the reservation was asserted
        // under; null ⇒ nothing to correlate — report only, never release.
        if (report.requestId === null) continue;
        const order = await options.inbox.getOrder(tenantId, report.requestId);
        if (order === null) continue;
        const peerWithoutRun = order.orderKey.startsWith('peer:') && order.runId === null;
        const run =
          order.runId !== null
            ? await options.runs.getRun(order.runId)
            : peerWithoutRun && options.runs.findDelegatedRun
              ? await options.runs.findDelegatedRun(tenantId, order.orderKey)
              : null;
        if (run === null) {
          if (
            peerWithoutRun &&
            options.runs.findDelegatedRun &&
            ['rejected', 'cancel_barred'].includes(order.state) &&
            order.budgetReference === report.reservationId
          )
            await options.budget.settle(report.reservationId, 0);
          continue;
        }
        // Live runs are untouchable here (R16). Terminal runs get their
        // true-up — this beat is idempotent, so a crash mid-pass just
        // re-runs it on the next beat.
        if (run.status !== 'succeeded' && run.status !== 'failed' && run.status !== 'canceled') {
          continue;
        }
        // Bills land under the order's SEALED reference; settleDelegation-
        // BudgetActual queries facts and settles the ledger under the SAME
        // string, so it is only usable when the sealed reference IS the
        // reservation id (the derived-reference discipline). A divergent
        // sealed reference goes straight to the conservative proof — its
        // real bills stay recorded as the auditable adjustment.
        let reason = 'divergent-budget-reference';
        if (order.budgetReference === report.reservationId) {
          reason = 'unpriced-calls';
          if (!(await options.usage.hasUnpricedCalls(tenantId, report.reservationId))) {
            const actual = await settleDelegationBudgetActual(options.budget, options.usage, {
              tenantId,
              budgetReference: report.reservationId
            });
            if (actual.settled) continue;
            reason = actual.reason;
          }
        }
        await options.budgetRecovery.settleOnEndProof(tenantId, {
          orderKey: order.orderKey,
          budgetReference: report.reservationId,
          amountCents: report.amount,
          basis: options.budgetRecovery.orphanBasis(report, `run-terminal-${reason}`),
          reservationId: report.reservationId
        });
      }
    }
  };
}

export async function startPersonalLocal(
  config: AppConfig,
  options: PersonalLocalOptions = {}
): Promise<PersonalLocalRuntime> {
  if (selectApplicationStorage(config).engine !== 'sqlite')
    throw new Error('Trusted host requires its configured SQLite storage adapter');
  assertPersonalLocalConfig(config);
  const layout = resolvePersonalDataRoot(config.personal!.dataRoot!);
  await ensurePersonalDataLayout(layout);
  const capacity = await measurePersonalDataCapacity(layout.root);
  if (
    capacity.freeBytes < PERSONAL_DATA_CAPACITY_WARN_BYTES ||
    (capacity.totalBytes > 0 &&
      capacity.freeBytes / capacity.totalBytes < PERSONAL_DATA_CAPACITY_WARN_RATIO)
  ) {
    // §1 preflight: warn thresholds are advisory; local data use is never
    // blocked on them, and the warning names the fact, not a guess.
    console.warn(
      `[personal-local] low disk at ${layout.root}: ${capacity.freeBytes} bytes free of ${capacity.totalBytes}`
    );
  }

  // Desktop host vault (A05 startup protocol, wired 2026-10-18): resolve the
  // master-key ring BEFORE any composition or harness starts, so a broken,
  // locked or unavailable vault aborts boot with the typed code and nothing
  // half-composed is left behind. SecretsAccess is A02's fail-closed facade —
  // box() creates the key exactly once on first boot (host is the only
  // writer); the same instance serves every later consumer, and per-operation
  // reads keep failing closed if the keychain locks afterwards. A bare CLI
  // launch passes no provider and keeps the historical argv-free behavior.
  const hostKey = options.hostKey ?? null;
  const secrets = hostKey === null ? null : new SecretsAccess(hostKey);
  if (!secrets) throw new Error('local_owner_host_key_required');
  await secrets.box();
  const outboundSealer = new SecretsAccessOutboundSealer(secrets);
  // Same channel, same key ring: the trusted host identity reads the provider
  // exactly like SecretsAccess above (the boot-time box() call already proved
  // the ring available), so identity and encryption can never disagree on
  // which key is active. Absent channel ⇒ absent identity, honestly.
  const hostIdentity = hostKey === null ? null : createProviderBackedHostIdentity(hostKey);
  const secretsBootState: 'available' | 'not-configured' =
    secrets !== null ? 'available' : 'not-configured';

  // A02 identity-backed account resolution for personal model preferences
  // (EC-05): opened lazily over the owner database — the catalog store only
  // consults the resolver per operation (savePreference/getPreference),
  // never during composition build, so referencing `database` (bound right
  // after the runtime starts) is safe by execution order.
  let catalogResolver: SqliteCatalogOwnerResolver | null = null;
  const catalogAccounts: CatalogOwnerResolver = {
    resolveOwnerId: async (tenantId, userId) => {
      catalogResolver ??= await SqliteCatalogOwnerResolver.open(database);
      return catalogResolver.resolveOwnerId(tenantId, userId);
    }
  };

  // A2 run-scope bridge: the ledger's AgentRunService needs the singleton
  // actor's tenant, but the actor resolver is created further down (and the
  // actor itself exists only after first bootstrap). The holder starts
  // null-safe — every submit honestly refuses missing_service until the real
  // resolver is installed and an actor exists.
  let delegationCommands: SqliteDelegationCommands | undefined;
  let peerDelegation: LocalPeerDelegation | undefined;
  let delegationOutbox: SqliteDelegationOutboxStore | undefined;
  let delegationInitiator: PersonalLocalRuntime['delegationInitiator'];
  const actorResolution: { resolve: () => Promise<LocalActor | null> } = {
    resolve: async () => null
  };
  // Same holder pattern for the model catalog services (A03's stores mount
  // inside the composition; this entry reads them only lazily, on the same
  // first-submission path that needs an actor — by which time the runtime
  // below has long since provided them).
  const catalogServices: { get: () => PersonalLocalModelCatalogServices | null } = {
    get: () => null
  };
  // B04 parity for the desktop host (A03 ruling request, 2026-10-18): the
  // catalog's provider-change hook. The governed route set is owned by the A2
  // bridge block below — it composes the client lazily from the singleton
  // actor, which does not exist until first bootstrap — so the hook is a
  // holder that block fills (`local-entry`'s usual lazy pattern). Every
  // application swaps the WHOLE catalog route set via updateCatalogRoutes:
  // a per-provider add would leave a deleted provider's route serving.
  const catalogRouteRefresh: { refresh: (() => void) | null } = { refresh: null };
  // A2 model-target binding (user priority ④, 2026-10-18): the ledger's
  // ExecutionTarget over the host's OWN SQLite catalog — dispatch re-resolves
  // model→route→provider→baseUrl+sealed credential per generate, so rotation
  // is absorbed and there is never a cached token or an echo fallback. The
  // accessor is LAZY (called exactly once, on the first submission that also
  // resolves the actor): a transiently unreadable keychain throws through —
  // the agent does not cache on a throw, the next submit retries — while a
  // still-absent actor keeps the service uncomposed and every submit refused
  // missing_service. Absent entirely (no vault channel, or an A1 host) ⇒ the
  // option is undefined and the composition stays targetless: model-call
  // intents stay pending in the durable ledger, never a fabricated result.
  const modelTarget =
    secrets === null || options.admissionRuns !== true
      ? undefined
      : async () => {
          const actor = await actorResolution.resolve();
          if (!actor) return null;
          const services = catalogServices.get();
          if (!services) return null;
          return createPersonalLocalModelTarget({
            readMedia: async (principal, source, signal, invocation) => {
              await validateFileModelInputs.media(principal, invocation, source, signal);
              const media = await documentModelMediaReader(sessionAttachments)(
                principal,
                source,
                signal
              );
              await validateFileModelInputs.media(principal, invocation, source, signal);
              return media;
            },
            validateInput: validateFileModelInputs,
            writeOutput: documentModelOutputWriter(sessionAttachments),
            governance: {
              ...(await localModelGovernance(database)),

              goalBudget: createGoalModelBudgetResolver({
                runs: {
                  getRun: async (id) => runtime.context.personalLocalRuns?.store.getRun(id) ?? null
                },
                admission: runtime.context.personalLocalSessions.admission,
                goals: runtime.context.personalLocalSessions.store
              })
            },
            governedClient: createGovernedDispatchModelClient,
            store: services.catalog,
            composeClient: (local, governance) => connectedModels.client(local, governance),
            credentials: new ProviderCredentialResolver(await secrets.box()),
            principal: { tenantId: actor.tenantId, userId: actor.userId },
            // A04 request 17: the billing wrap fills in with the delegation
            // composition below (same holder pattern as submissionWake) —
            // until then model calls run unmetered into the delegation
            // ledger, exactly as before the seam existed.
            ...(delegationBilling.billing === undefined
              ? {}
              : { wrap: delegationBilling.billing.wrap })
          });
        };
  // A04 request 15a (A2 session execution lane, 2026-10-18): the submission
  // resolver for the SAME AgentRunService the target above joins — a real
  // ExecutionBindingAuthority over this host's own facts. Same-source
  // discipline as the target: the SAME SQLite catalog, and a credential
  // resolver over the SAME `secrets.box()` ring the dispatch client reads
  // (rotation between submission and dispatch is absorbed by design — never
  // cached into a binding); account liveness reads the identity directory's
  // getUser (a missing or non-active account refuses; this host never
  // invents an alive principal). The plugin hands the factory the exact
  // target instance it mounted, so a binding can never seal a capability
  // this host cannot execute. Undefined exactly when modelTarget is — the
  // service stays resolver-less (trusted-local profile), and hosts with a
  // model slice but an empty catalog now refuse model submissions AT ACCEPT
  // (model_unavailable) instead of converging a failure receipt at dispatch:
  // both honest, the former stricter (A04 二十二轮 behavior note).
  // All IO remains brokered by the existing targets; only pure graph code is
  // admitted to the OS worker. This delegate never reads model-owned authority.
  let sandboxModelTarget: ExecutionTarget | null = null;
  let localConnectorTarget: ConnectorToolTarget | undefined;
  let appStoreCredentialAuthority: LocalAppStoreCredentialAuthority | undefined;
  let httpApplicationExecution: LocalHttpApplicationExecution | undefined;
  const installedApplicationSources: InstalledApplicationSourceAdapter[] = [];
  let localPermissions: CapabilityPermissions | undefined;
  let localDocumentInput: import('@keeco/document').DocumentConsumerGuard | undefined;
  const documentAccess: import('@keeco/document').DocumentConsumerGuard = (
    actor,
    operation,
    validate,
    action
  ) => {
    if (!localDocumentInput) return Promise.reject(new Error('documents_authority_unavailable'));
    return localDocumentInput(actor, operation, validate, action);
  };
  let localFileInput: ReturnType<typeof localFilesAuthority>['input'] | undefined;
  let localApplicationInvocation: SqliteApplicationInvocation | undefined;
  let agendaPrincipalOf: (runId: string) => Promise<Principal | null> = async () => null;
  let localConnectionInteractions: ConnectorConnectionInteractions | undefined;
  let localConnectionPreparation: ConnectorToolPreparation | undefined;
  const sandbox = new SandboxedGraphRuntime({
    id: 'sandbox-resource-broker',
    kind: 'local-trusted',
    trusted: true,
    canExecute: (id) =>
      [
        sandboxModelTarget,
        localTools,
        localConnectorTarget,
        localMcp?.target,
        localData?.target
      ].some((t) => t?.canExecute(id)),
    describeCapability: (id) =>
      [sandboxModelTarget, localTools, localConnectorTarget, localMcp?.target, localData?.target]
        .map((t) => t?.describeCapability(id))
        .find(Boolean) ?? null,
    execute: (command, context) => {
      const target = [
        sandboxModelTarget,
        localTools,
        localConnectorTarget,
        localMcp?.target,
        localData?.target
      ].find((t) => t?.canExecute(command.capabilityId));
      if (!target) throw new Error('sandbox_broker_capability_unavailable');
      return target.execute(command, context);
    }
  });
  const sandboxLane = () => ({
    id: sandbox.target.id,
    osIsolation: sandbox.available,
    capabilityIds: []
  });
  let identityDirectory: SqliteIdentityStore | undefined;
  let localData: Awaited<ReturnType<typeof mountLocalDataChat>> | undefined;
  let localDataDependencies: ReturnType<typeof appStoreDataDependencies> | undefined;
  let localMcp: Awaited<ReturnType<typeof openLocalStandardPlugins>> | undefined;
  let applicationExecution: ApplicationExecution | undefined;
  let applicationSessions: ApplicationSessionAuthority | undefined;
  let localSkills: Awaited<ReturnType<typeof openLocalSkills>> | undefined;
  let localGraphCompositions: GraphSessionCompositions | undefined;
  let localAuthoring: Awaited<ReturnType<typeof openLocalAuthoring>> | undefined;
  let localAgents: Awaited<ReturnType<typeof openLocalAgents>> | undefined;
  let localWorkflows: Awaited<ReturnType<typeof openLocalWorkflowExecution>> | undefined;
  let localAutomation: Awaited<ReturnType<typeof openLocalAutomation>> | undefined;
  let localBindingAuthority: ExecutionBindingAuthority | undefined;
  const withLocalBindingCommitGuard: ExecutionBindingAuthority['withBindingCommitGuard'] = (
    binding,
    action,
    guardOptions
  ) => {
    if (!localBindingAuthority) throw new Error('installed_agent_commit_guard_unavailable');
    return localBindingAuthority.withBindingCommitGuard(binding, action, guardOptions);
  };
  let localMemory: Awaited<ReturnType<typeof openLocalMemory>> | undefined;
  let localSessionEvidence: SessionEvidenceReader | undefined;
  let localOfficeCatalogReader:
    import('@keeco/execution-plane').OfficeCatalogHistoryReader | undefined;
  let dataRetainer: ArtifactReferenceRetainer | undefined;
  const submissionResolver =
    modelTarget === undefined || secrets === null
      ? undefined
      : async ({
          target,
          scope
        }: {
          readonly target: ExecutionTarget;
          readonly scope: RunScope;
        }): Promise<ExecutionBindingAuthority | null> => {
          sandboxModelTarget = target;
          const services = catalogServices.get();
          if (!services) return null;
          // Same lazy-open discipline as catalogAccounts above: reads happen
          // per resolution, never during composition build (the owner
          // database is bound long before the first submission can occur).
          identityDirectory ??= await SqliteIdentityStore.open(database);
          localBindingAuthority = createPersonalLocalSubmissionResolver({
            ...(applicationSessions ? { applications: applicationSessions } : {}),
            applicationSources: localAppStoreSourceBindings({
              installations: runtime.context.appStore.installations,
              adapters: () => installedApplicationSources,
              withOwnerCommitGuard: async (principal, task) => {
                const local = principal.localOwnerAuthentication;
                if (!local || !appStoreCredentialAuthority)
                  throw new Error('application_source_owner_required');
                return appStoreCredentialAuthority.consumeOwner(
                  { kind: 'local-owner', id: local.ownerId },
                  local.deviceId,
                  task
                );
              },
              owner: async (principal) => {
                const current = await owners.current();
                if (
                  !current ||
                  principal.subject.kind !== 'user' ||
                  principal.subject.id !== current.userId ||
                  principal.tenantId !== current.tenantId ||
                  principal.localOwnerAuthentication?.ownerId !== current.ownerId ||
                  principal.localOwnerAuthentication.deviceId !== current.deviceId
                )
                  throw new Error('application_source_owner_required');
                return { kind: 'local-owner', id: current.ownerId };
              }
            }),
            connectionTools: () =>
              Promise.resolve(
                connectionToolPins(runtime.context.connections.registry, localHostFacts)
              ),
            sessionConnectors: async (principal, selections) => {
              const installed = selections.filter((selection) => selection.storeInstallationId);
              const legacy = selections.filter((selection) => !selection.storeInstallationId);
              if (installed.length && !httpApplicationExecution)
                throw new Error('app_store_host_unavailable');
              return [
                ...(legacy.length
                  ? await resolveSessionConnectors(
                      () => runtime.context.connections.service,
                      principal,
                      legacy
                    )
                  : []),
                ...(installed.length
                  ? await httpApplicationExecution!.resolve(principal, installed)
                  : [])
              ];
            },
            ...(localSkills ? { skills: localSkills.authority } : {}),
            pluginEnabled: (pluginKey) =>
              pluginKeyEnabled(
                async (sql, values) =>
                  (await database.query(sql.replace(/\$\d+/g, '?'), [...values])).rows,
                config.runtime.workspaceId,
                pluginKey
              ),
            ...(localMcp ? { plugins: localMcp.catalog } : {}),
            ...(localAgents
              ? { agents: localWorkflows?.pins ?? localAgents.pins, agentDebug: localAgents.debug }
              : {}),
            catalog: services.catalog,
            credentials: new ProviderCredentialResolver(await secrets.box()),
            modelAuthority: connectedModels.authority(
              modelAuthorityOf(
                services.catalog,
                new PersonalLocalModelAccessPolicy(services.catalog, async (principal) => [
                  principal
                ]),
                new ProviderCredentialResolver(await secrets.box())
              ),
              services.catalog
            ),
            identity: identityDirectory,
            sandbox: sandboxLane,
            targets: [
              target,
              sandbox.target,
              ...(localTools ? [localTools] : []),
              ...(localConnectorTarget ? [localConnectorTarget] : []),
              ...(localData ? [localData.target] : []),
              ...(localMcp ? [localMcp.target] : []),
              ...(applicationExecution ? [applicationExecution.target] : [])
            ],
            sessionComposition: (principal, selections) =>
              composeLocalPlugins(principal, selections),
            scope
          });
          const revalidate =
            localBindingAuthority.revalidateForDispatch.bind(localBindingAuthority);
          localBindingAuthority.revalidateForDispatch = async (claim) => {
            try {
              await peerDelegation?.assertRun(claim.run.id, claim.run.tenantId);
            } catch {
              return {
                ok: false,
                reason: 'credential_revoked',
                message: 'Peer task authorization unavailable'
              };
            }
            return revalidate(claim);
          };
          return localBindingAuthority;
        };
  // A04 request 17 holder: the delegation block fills this once its stores
  // exist; the wrap above reads it lazily on first target resolution.
  const delegationBilling: { billing?: PersonalLocalDelegationBilling } = {};
  // A04 request 18 wake holder: filled after the pump and the bridge exist
  // (both compose later than the runtime options below) — until then a
  // durable admit simply waits the pump interval, same as before the seam.
  const submissionWake: { wake?: (runId: string) => void } = {};
  const runtime = await createLocalPlatformRuntime({
    sqliteFilename: layout.databaseFile,
    beforeDatabaseMigrations: (db) => pinLegacyOwnerDatabase(db, layout.backupsDir),
    localOwner: {
      sessionTtlMs: config.identity.sessionTtlMs,
      deviceName: hostname(),
      sealer: outboundSealer
    },
    monitorCapacity: config.monitor.capacity,
    ownerId: 'local',
    // A03's catalog/revision stores are mounted now (data layer ready); their
    // HTTP routes join with the A2 slice — reported honestly below.
    modelCatalog: true,
    catalogAccounts,
    ...(options.admissionRuns === true
      ? {
          admissionRuns: true,
          approvalPolicy: {
            waiver: async (input) => {
              const runs = runtime.context.personalLocalRuns;
              if (!runs || !localPermissions || !sessionDocuments) return 'authorization-required';
              return createSqliteSessionApprovalPolicy(
                database,
                runs.store,
                sessionDocuments,
                () => localAuthoring?.sessionOwnedTools() ?? [],
                localPermissions
              ).waiver(input);
            }
          },
          toolTargets: () => [
            sandbox.target,
            ...(localTools ? [localTools] : []),
            ...(localConnectorTarget ? [localConnectorTarget] : []),
            ...(localData ? [localData.target] : []),
            ...(localMcp ? [localMcp.target] : [])
          ],
          harnessExecution: secrets !== null,
          delegationPrincipal: async () => {
            const actor = await actorResolution.resolve();
            const owner = await owners.current();
            return actor &&
              owner &&
              actor.userId === owner.userId &&
              actor.tenantId === owner.tenantId
              ? {
                  localOwnerAuthentication: {
                    kind: 'local-owner' as const,
                    ownerId: owner.ownerId,
                    deviceId: owner.deviceId,
                    proof: {
                      kind: 'loopback' as const,
                      channel: 'trusted-host' as const,
                      verifiedAt: new Date().toISOString()
                    }
                  },
                  tenantId: actor.tenantId,
                  workspaceId: config.runtime.workspaceId,
                  subject: { kind: 'user' as const, id: actor.userId },
                  source: 'trusted-local' as const,
                  delegatedBy: null
                }
              : null;
          },
          runScope: async () => {
            const actor = await actorResolution.resolve();
            if (!actor) return null;
            return { tenantId: actor.tenantId, workspaceId: config.runtime.workspaceId };
          },
          ...(modelTarget === undefined ? {} : { modelTarget }),
          ...(submissionResolver === undefined ? {} : { submissionResolver }),
          graph: () =>
            localWorkflows?.graph ??
            (localAgents
              ? createLocalGraphPort({
                  db: database,
                  platform: localAgents.store,
                  sandbox,
                  pins: localAgents.pins,
                  debug: localAgents.debug,
                  sessionComposition: localGraphCompositions,
                  runs: () => runtime.context.personalLocalRuns?.agent() ?? Promise.resolve(null)
                })
              : null),
          onSubmitted: (runId: string) => submissionWake.wake?.(runId)
        }
      : {})
  });
  const commandPlugins = new SessionCommandPlugins(runtime.context);
  const database = runtime.context.sqliteDatabase;
  const runtimePluginControls = await openRuntimePluginControls(
    { sqlite: database },
    config.runtime.workspaceId
  );
  // S23 backup sweep (A01 composition, 2026-10-18): verified same-disk
  // snapshots of THIS owner database into `<dataRoot>/backups/`, with a
  // bounded retention set and a measured recovery point. A restart scans the
  // existing pairs BEFORE it produces a new one, so the reported point is the
  // real file time rather than "just backed up". Boot never blocks on it and
  // a failing backup domain never aborts local use (H25): the pass is
  // detached and its typed failure shows up in the capability row and
  // `maintenance.lastError`. The manual trigger for S23 lives on the returned
  // object (`maintenance.sweepNow()`), not on a CLI flag.
  const maintenance = new LocalMaintenanceSweep({
    database,
    backupsDir: layout.backupsDir,
    ...(options.hostKey?.deferHeavyMaintenance
      ? { deferHeavyWork: () => options.hostKey!.deferHeavyMaintenance!() }
      : {}),
    onError: (error) => {
      const code =
        error instanceof Error && typeof (error as Error & { code?: unknown }).code === 'string'
          ? String((error as Error & { code?: unknown }).code)
          : error instanceof Error
            ? error.message
            : String(error);
      console.warn(`[personal-local] backup sweep failed: ${code}`);
    }
  });
  await maintenance.start();
  const sessions = runtime.context.personalLocalSessions;
  catalogServices.get = () => runtime.context.personalLocalModelCatalog ?? null;
  // F01 (§28.2), the SQLite twin of app.ts's pool-gated attach: the
  // production session-persistence backend goes on the bootstrap BEFORE the
  // first generation can mount (useSessionPersistence refuses after one
  // exists, by design) — this host mounts none yet, so the window is exactly
  // the designed one, and the day the composition slice mounts a default
  // generation its bridged sessions persist through the same owner database.
  // Attached unconditionally: the SQLite owner always exists here, and with
  // no generation the plugin is simply dormant (A1 hosts included).
  runtime.harness.useSessionPersistence(createSqliteSessionPersistencePlugin(database));

  // EC-03a startup gate (A02 persistent-capability): ask the identity
  // authority whether it can actually own its domain on this owner —
  // migrations current + one transactional write/read probe — before any
  // serving surface exists. The check itself never throws; this entry
  // aborts boot on a !ok result instead of serving without identity.
  const identityCapability = await verifyPersistentIdentityCapability(database);
  if (!identityCapability.ok)
    throw new Error(identityCapability.detail ?? identityCapability.reason);

  const owners = runtime.context.device;
  try {
    await runtime.context.appStore.nativeSource.initialize({
      kind: 'local-owner',
      id: (await owners.ensure()).ownerId
    });
  } catch (error) {
    // A failed trusted catalog bootstrap must not leave a serving empty catalog
    // or retain the SQLite owner lock. The next boot resumes mapped drafts.
    await maintenance.stop();
    await runtime.close();
    throw error;
  }
  await new SqliteAccountConnections(database, outboundSealer).ready();

  const meta = new SqliteArtifactMetaStore(database);
  await meta.initialize();
  const references = new SqliteArtifactReferenceIndex(database);
  await references.initialize();
  // Byte retention consults BOTH sources (A03 §3 wiring): the reference
  // index's pins AND live session-resource links — either one keeps bytes
  // alive through a GC/reconcile pass. The retainer is structural, so the
  // OR composition stays a plain object, no second index.
  const sessionResources = new SqliteSessionResourceStore(database);
  await sessionResources.initialize();
  const sessionRetainer = new SessionResourceArtifactRetainer(sessionResources);
  const artifactRetainer: ArtifactReferenceRetainer = {
    retained: async (fact) =>
      (await runtime.context.appStore.applications.retained(fact)) ||
      (await runtime.context.appStore.externalStore.retained(fact)) ||
      (await references.retained(fact)) ||
      (await sessionRetainer.retained(fact)) ||
      (await dataRetainer?.retained(fact)) === true
  };
  const artifacts = new ArtifactService(
    meta,
    new FsBlobStore(layout.objectsDir),
    undefined,
    undefined,
    artifactRetainer
  );
  // Crash residue from an interrupted upload blocks its idempotent key on this
  // host (no periodic GC tick here). Heal at boot: verifying rows whose bytes
  // are present publish, the rest retire, and put() reclaims what is provably
  // stalled for the same writer retrying identical content.
  void artifacts
    .reconcile({ limit: 500 })
    .then(
      (report) => {
        if (report.promoted || report.failed)
          console.warn(
            `[personal-local] artifact recovery at boot: promoted=${report.promoted} retired=${report.failed}`
          );
      },
      () => undefined
    )
    .then(() => artifacts.collectGarbage({ limit: 500 }).catch(() => undefined));
  if (secrets)
    runtime.context.appStore.applications.attachArtifacts(
      artifacts,
      externalArtifactCipher(secrets)
    );
  runtime.context.appStore.attachExternalPublication(
    artifacts,
    config.appStoreScanner ? new ExternalContentScanner(config.appStoreScanner) : undefined,
    {
      ...(secrets ? { cipher: externalArtifactCipher(secrets) } : {}),
      authorize: async (owner, proof) => {
        if (!proof || typeof proof !== 'object' || owner.kind !== 'local-owner') return false;
        const source = proof as { kind?: string; ownerId?: string };
        return (
          source.kind === 'local-owner' &&
          source.ownerId === owner.id &&
          (await owners.ensure()).ownerId === owner.id &&
          (await secrets?.state()) === 'available'
        );
      }
    }
  );
  // EC-05a composition root (§9.1): policy over the identity owner, bytes and
  // retention over the artifact owner — one MaterialTransfer, no second sink.
  const materialPolicy = await SqliteMaterialPolicy.open(database);
  const materials = new MaterialTransfer(artifacts, references, materialPolicy);

  const publications = new SqliteCompositionPublicationStore(database);
  await publications.initialize();

  // EC-05 assembly (interfaces.md §9.1, A01 is the sole compositor): the
  // durable sync state, the handoff records and the claim plans each own
  // exactly their registered migration domain; domains read business rows
  // only through the injected dialect-agnostic query fn. document/memory are
  // not mounted on this host, so they are NOT registered — pulling them is an
  // explicit error, never a silent empty stream. `createSyncRuntime` (A03)
  // wraps the SAME stores into the service + read-only status viewer; the
  // page/ack engine is a second stateless instance over the same state store
  // (§9.2): every durable fact stays single-writer in SyncStateStore.
  const syncState = new SqliteSyncStateStore(database);
  await syncState.initialize();
  const handoffs = new SqliteHandoffStore(database);
  await handoffs.initialize();
  const claims = new SqliteAccountClaimStore(database);
  await claims.initialize();
  const sqlitePlaceholder = (): string => '?';
  const syncQuery = async (sql: string, params: readonly (string | number | null)[]) =>
    (await database.query(sql, [...params])).rows;
  // S16 lagging window, desktop proof (A03 §8 premise 2 wiring): this host
  // has ONE synchronous SQLite writer, so commit-to-stamp distance is 0, and
  // the in-process Date.now — the same clock the desktop stores stamp with —
  // is the authority (openSqliteSyncRuntime's documented default, stated here
  // because this entry wires its domains directly). Kinds name exactly the
  // three domains this host serves; memory stays unregistered (no
  // visibleScopes authority), so pulling it is an explicit refusal.
  const domains = buildSyncDomains({
    query: syncQuery,
    placeholder: sqlitePlaceholder,
    kinds: ['session', 'artifact', 'model-config'],
    ...(options.syncSelection === undefined ? {} : { selection: options.syncSelection }),
    clock: () => Promise.resolve(Date.now()),
    maxTransactionDurationMs: 0,
    timeParam: sqliteTimeParam
  });
  // A02's identity governance now guards every handoff ACTIVATION on this
  // host (EC-05c: personal tenants may move their own authority; organization
  // tenants are refused `enterprise_authority`; unknown/suspended fail
  // closed) — re-verified per activation, never cached.
  const handoffGovernance = await SqliteHandoffGovernance.open(database);
  const syncRuntime = createSyncRuntime({
    state: syncState,
    handoff: handoffs,
    domains,
    governance: handoffGovernance
  });

  const status = (): LocalRuntimeStatus => ({
    mode: 'personal-local',
    stage: options.admissionRuns && modelTarget ? 'execution' : 'data',
    capabilities: localCapabilities(
      options.admissionRuns === true,
      secretsBootState,
      modelTarget !== undefined,
      maintenance.capability()
    ),
    maintenance: maintenance.facts()
  });

  // B-batch connection transport (§9.3): pairing invitations, device
  // credential rotation/status, connection leases and account merges all run
  // on the identity owner database. The ports are the sole trust authority —
  // the token reader only PRESENTS what the caller brought (Authorization
  // header first, the local session cookie second); it never validates.
  //
  // P1 repair (2026-10-18): outbound enrollments are sealed at rest by the
  // SAME host keyring `secrets` resolved above (A02's frozen
  // OutboundCredentialSealer port). A host without a vault passes no sealer
  // and the outbound write/read faces refuse honestly with
  // OUTBOUND_SECRETS_UNAVAILABLE — there is deliberately no plaintext or
  // dev-key fallback; only the endpoint facts stay readable.
  const deviceTrust = await SqliteDeviceTrustStore.open(database, {
    ...(outboundSealer === undefined ? {} : { outboundSealer })
  });
  const connectedModels = new LocalConnectedModels({
    links: new SqliteAccountConnections(database, outboundSealer),
    credentials: deviceTrust,
    actor: () => actorResolution.resolve(),
    ...(options.outboundEnrollment?.fetchImpl
      ? { fetchImpl: options.outboundEnrollment.fetchImpl }
      : {})
  });
  const companionStore = await PersistentCompanionSettings.sqlite(database);

  const resolveActor = createLocalActorResolver(database);
  actorResolution.resolve = resolveActor;
  const externalSkillPackages = externalSkillPackageAccess(
    runtime.context.appStore.catalog,
    runtime.context.appStore.externalPublication!.source,
    async () => {
      const actor = await resolveActor();
      return actor
        ? {
            owner: { kind: 'local-owner', id: actor.ownerId },
            scope: { tenantId: actor.tenantId, userId: actor.userId }
          }
        : null;
    }
  );
  const authorityCeilingSource = await SqliteAuthorityCeilingSource.open(database);
  const localExecutionPrincipal = async (actor: { tenantId: string; userId: string }) => {
    const owner = await owners.current();
    if (!owner || owner.tenantId !== actor.tenantId || owner.userId !== actor.userId)
      throw new Error('local_owner_required');
    const ceiling = await authorityCeilingSource.ceiling({
      subject: { kind: 'local-owner', ownerId: owner.ownerId },
      workspaceId: config.runtime.workspaceId
    });
    if (!ceiling.ok || !ceiling.facts.localOwnerAuthentication)
      throw new Error('local_owner_required');
    return {
      tenantId: actor.tenantId,
      workspaceId: config.runtime.workspaceId,
      subject: { kind: 'user' as const, id: actor.userId },
      source: 'trusted-local' as const,
      delegatedBy: null,
      localOwnerAuthentication: ceiling.facts.localOwnerAuthentication
    };
  };
  const observeCalendar =
    options.hostProfile !== 'mobile'
      ? createLocalGoalCalendarObserver({
          database,
          principal: localExecutionPrincipal,
          todos: () => runtime.context.personalTodos,
          agenda: () => runtime.context.meetingAgenda
        })
      : undefined;
  const credentialStore = secrets
    ? await SqliteCredentialStore.open(database, () => secrets.box())
    : null;
  const legacyConnectionOwners = new Map(
    (await database.query('SELECT account_id,owner_id FROM host_owner_legacy_accounts')).rows.map(
      (row) => [String(row.account_id), String(row.owner_id)]
    )
  );
  if (credentialStore)
    await migrateLocalConnectorCredentials(
      credentialStore,
      (await owners.current())!.ownerId,
      legacyConnectionOwners
    );
  if (credentialStore)
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/credentials',
      plugin: createCredentialsPlugin(credentialStore)
    });
  // 2026-10-30 身份、设备与连接器的插件设计：统一授权端口（§4.2）+
  // 平台事实 + 出站网关先于连接条目挂载；桌面/移动是设备权威宿主。
  const authorizationAudit = await SqliteAuthorizationAuditStore.open(database);
  const egressAudit = await SqliteEgressAuditStore.open(database);
  await runtime.composition.mount({
    name: '@keeco/identity/authorization',
    plugin: createAuthorizationPortPlugin({
      hostAuthority: 'device',
      auditRequired: true,
      auditSink: (entry) => authorizationAudit.append(entry)
    })
  });
  const localHostFacts = personalHostFacts(
    options.hostProfile === 'mobile' ? 'mobile' : 'desktop',
    options.hostProfile === 'mobile'
      ? { platform: 'ios' }
      : {
          confidentialAppStorage:
            credentialStore !== null && (await secrets.state()) === 'available'
        }
  );
  await runtime.composition.mount({
    name: '@keeco/connections/host-facts',
    plugin: createHostFactsPlugin(localHostFacts)
  });
  await runtime.composition.mount({
    name: '@keeco/connections/egress',
    plugin: createEgressPlugin({
      auditRequired: true,
      auditSink: (entry) => egressAudit.append(entry)
    })
  });
  // §5 核心存储：每安装 SQLite；schema 随域迁移（工厂内建表）。
  const connectionCoreStore = new SqliteConnectionCoreStore(database);
  await connectionCoreStore.migrate();
  await connectionCoreStore.migrateLocalProviderAppOwners();
  // §7.5 设备端远端调用面：已关联（connected）云端账号给出目标；凭据逐次
  // 取自出站登记（轮换/撤销即时生效）。无关联或无登记时通道如实拒绝，
  // 按固定linkId核验归属与登记来源，绝不取首条链接或回退到其他账号。
  const remoteCloudLinks = new SqliteAccountConnections(database, outboundSealer);
  const remoteConnectionTargets = createRemoteConnectionTargets({
    currentOwner: async () => {
      const actor = await resolveActor();
      return actor?.ownerId
        ? { ownerId: actor.ownerId, tenantId: actor.tenantId, userId: actor.userId }
        : null;
    },
    links: remoteCloudLinks,
    trust: deviceTrust
  });
  await runtime.composition.mount({
    name: '@keeco/plugins/builtin/connections',
    projection: connectionsProjection,
    plugin: createConnectionsPlugin({
      ...(credentialStore ? {} : { store: null }),
      ...(connectionCoreStore ? { coreStore: connectionCoreStore } : { coreStore: null }),
      egress: runtime.context.egress,
      hostFacts: localHostFacts,
      authorization: runtime.context.authorization,
      evaluatorPort: runtime.context.authorization,
      remoteIndex: createHttpRemoteConnectionIndex(remoteConnectionTargets),
      remoteInvoke: createHttpRemoteInvokeChannel(remoteConnectionTargets),
      legacyOwner: async (accountId, reader) => {
        const sql = 'SELECT owner_id FROM host_owner_legacy_accounts WHERE account_id=?';
        const row = (await (reader ?? database).query(sql, [accountId])).rows[0];
        if (!row) return null;
        const ownerId = String(row.owner_id);
        reader?.beforeCommit?.([
          {
            sql: sql + ' AND owner_id=?',
            params: [accountId, ownerId],
            expectRows: 1
          }
        ]);
        return ownerId;
      },
      resolveOwnerId: async (tenantId, userId, reader) => {
        const sql = `SELECT h.owner_id FROM host_owners h
          JOIN identity_users u ON u.id=h.owner_user_id AND u.tenant_id=h.tenant_id
          JOIN identity_tenants t ON t.id=h.tenant_id AND t.status='active'
          WHERE h.singleton=1 AND u.status='active' AND h.tenant_id=? AND u.id=?`;
        const row = (await (reader ?? database).query(sql, [tenantId, userId])).rows[0];
        if (!row) return null;
        const ownerId = String(row.owner_id);
        reader?.beforeCommit?.([
          {
            sql: sql + ' AND h.owner_id=?',
            params: [tenantId, userId, ownerId],
            expectRows: 1
          }
        ]);
        return ownerId;
      }
    })
  });
  // 认证方式（§12）：桌面/移动发起授权（含 CLI）；设备码与秘密表单常备。
  await runtime.composition.mount(
    authMethodRegistration(
      '@keeco/connections/auth-device-code',
      createDeviceCodeAuthMethod(),
      runtimePluginControls
    )
  );
  await runtime.composition.mount(
    authMethodRegistration(
      '@keeco/connections/auth-oauth-pkce',
      createOAuthPkceAuthMethod(),
      runtimePluginControls
    )
  );
  await runtime.composition.mount(
    authMethodRegistration(
      '@keeco/connections/auth-client-credentials',
      createFeishuAppAuthMethod(),
      runtimePluginControls
    )
  );
  await runtime.composition.mount(
    authMethodRegistration(
      '@keeco/connections/auth-secret-input',
      createSecretInputAuthMethod(),
      runtimePluginControls
    )
  );
  await runtime.composition.mount(
    authMethodRegistration(
      '@keeco/connections/auth-cli',
      createCliAuthMethod({ command: 'tencent-meeting' }),
      runtimePluginControls
    )
  );
  await runtime.composition.mount(
    authMethodRegistration(
      '@keeco/connections/auth-mcp',
      createMcpAuthMethod(),
      runtimePluginControls
    )
  );
  await runtime.composition.mount({
    name: '@keeco/plugins/builtin/connections/host-network',
    plugin: createHostNetworkPlugin(options.peerNetwork)
  });
  await runtime.composition.mount({
    name: '@keeco/plugins/builtin/connections/device-discovery',
    plugin: createDeviceDiscoveryPlugin(createMdnsDeviceDiscoveryDriver())
  });
  if (outboundSealer) {
    const peerTrust = await SqlitePeerTrustStore.open(database, outboundSealer);
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/connections/peers',
      plugin: createPeerConnectionsPlugin(
        peerTrust,
        options.peerAdvertisement ?? createPeerAdvertisement()
      )
    });
  }
  if (credentialStore)
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/connectors/http-request/connector',
      plugin: createHttpRequestProviderPlugin()
    });
  if (credentialStore) {
    const mountedConnections = runtime.context.connections;
    if (!mountedConnections.management) throw new Error('connection_management_unavailable');
    appStoreCredentialAuthority = new LocalAppStoreCredentialAuthority({
      database,
      store: await SqliteAppStoreCredentialReferences.open(database),
      credentials: credentialStore,
      core: connectionCoreStore,
      management: mountedConnections.management,
      registry: mountedConnections.registry,
      refresh: (request) =>
        mountedConnections.refreshCoordinator?.refresh(request) ?? Promise.resolve(null),
      catalog: runtime.context.appStore.catalog,
      principal: async (requested) => {
        const owner = await owners.current();
        if (
          !owner ||
          requested.kind !== 'local-owner' ||
          requested.id !== owner.ownerId ||
          runtime.context.connections !== mountedConnections ||
          !mountedConnections.available
        )
          return null;
        const accepted = await localExecutionPrincipal(owner);
        const proof = accepted.localOwnerAuthentication;
        return {
          kind: 'local-owner',
          ownerId: owner.ownerId,
          deviceId: owner.deviceId,
          scope: { tenantId: owner.tenantId, userId: owner.userId },
          proof: proof.proof
        };
      }
    });
    runtime.context.appStore.attachSecrets({
      authorize: (owner, refs, uses) =>
        appStoreCredentialAuthority!.authorizeReferences(owner, refs, uses)
    });
    if (options.hostProfile !== 'mobile') {
      const authority = appStoreCredentialAuthority;
      await runtime.composition.mount({
        name: '@keeco/app-store/external-containers',
        plugin: {
          name: 'keeco-app-store-external-containers',
          inject: ['appStore'],
          provide: ['appStoreExternalContainers'],
          async apply(ctx) {
            const containers = await SqliteExternalAppContainers.open(
              database,
              ctx.appStore.installations,
              authority,
              credentialStore
            );
            ctx.effect(() => () => containers.close());
            ctx.provide('appStoreExternalContainers', containers);
          }
        }
      });
    }
  }
  // §7.1.6 生成作用域的工具目录：按平台事实过滤的连接器操作清单。
  await runtime.composition.mount({
    name: '@keeco/connections/tools',
    plugin: createConnectionsToolsPlugin({
      registry: () => runtime.context.connections?.registry ?? null,
      host: () => localHostFacts
    })
  });
  if (credentialStore) {
    await database.migrate('repository-submissions', 1, [{ sql: repositorySubmissionsTable }]);
    await migrateLocalOwnerTables(database, 'repository_submissions', [
      { table: 'repository_pull_submissions', legacyColumn: 'account_id', ownerColumn: 'owner_id' }
    ]);
    const submissions = new RepositorySubmissions(database, 'sqlite');
    const clone = options.hostKey?.chooseProjectDirectory
      ? async (input: import('@keeco/plugins/builtin/project-files').RepositoryCloneStart) => {
          try {
            return await runtime.context.localRepositoryClones.start(input);
          } catch (error) {
            if (error instanceof ProjectError)
              throw new ConnectorInvokeError('repository_clone_failed', error.message);
            throw error;
          }
        }
      : undefined;
    const cloneJobs: import('@keeco/connections').RepositoryHostingOptions['cloneJobs'] = clone
      ? {
          list: (actor) => runtime.context.localRepositoryClones.list(actor),
          get: (actor, id) => runtime.context.localRepositoryClones.get(actor, id),
          cancel: (actor, id) => runtime.context.localRepositoryClones.cancel(actor, id),
          reviewRecovery: (id, authority) =>
            runtime.context.localRepositoryClones.reviewRecovery(id, authority),
          recover: (id, revision, authority) =>
            runtime.context.localRepositoryClones.recover(id, revision, authority)
        }
      : undefined;
    const push: import('@keeco/connections').RepositoryPushHost | undefined = options.hostKey
      ?.chooseProjectDirectory
      ? {
          review: (input) => runtime.context.localRepositoryPushes.review(input),
          push: (input) => runtime.context.localRepositoryPushes.push(input),
          fetch: (input) => runtime.context.localRepositoryPushes.fetch(input),
          integrateReview: (input) => runtime.context.localRepositoryPushes.integrateReview(input),
          integrate: (input) => runtime.context.localRepositoryPushes.integrate(input),
          compare: (input) => runtime.context.localRepositoryPushes.compare(input),
          patch: (input) => runtime.context.localRepositoryPushes.patch(input),
          verify: (input) => runtime.context.localRepositoryPushes.verify(input),
          list: (input) => runtime.context.localRepositoryPushes.list(input)
        }
      : undefined;
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/connectors/github/provider',
      plugin: createGithubProviderPlugin({
        ...options.repositoryHosting?.github,
        submissions,
        ...(clone && cloneJobs ? { clone, cloneJobs } : {}),
        ...(push ? { push } : {})
      })
    });
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/connectors/gitee/provider',
      plugin: createGiteeProviderPlugin({
        ...options.repositoryHosting?.gitee,
        submissions,
        ...(clone && cloneJobs ? { clone, cloneJobs } : {}),
        ...(push ? { push } : {})
      })
    });
  }
  const connections = runtime.context.connections.service;
  const connectorRuns = runtime.context.personalLocalRuns;
  const connectionActorActive = async (
    principal: import('@keeco/agent-runtime').ExecutionPrincipal
  ) => {
    // Peer delegations require their own live grant check before this path can admit them.
    if (
      !principal.localOwnerAuthentication ||
      principal.accountAuthentication ||
      principal.peerAccess
    )
      return false;
    const current = await owners.current().catch(() => null);
    return (
      !!current &&
      current.ownerId === principal.localOwnerAuthentication.ownerId &&
      current.deviceId === principal.localOwnerAuthentication.deviceId &&
      current.tenantId === principal.tenantId &&
      current.userId === principal.subject.id
    );
  };
  let installedHttpRuntime: AppStoreHttpHost | undefined;
  if (connectorRuns) {
    httpApplicationExecution = new LocalHttpApplicationExecution({
      host: () => installedHttpRuntime,
      invocation: () => runtime.context.connections.invocation,
      core: connectionCoreStore,
      actorActive: connectionActorActive
    });
    const authority = createConnectorRunAuthorityPlugin({
      store: connectorRuns.store,
      hostAuthority: 'device',
      proofActive: connectionActorActive,
      application: async (request, run) =>
        (await localApplicationInvocation?.evaluate(request, run)) ?? false
    });
    agendaPrincipalOf = authority.principalOf;
    await runtime.composition.mount({
      name: '@keeco/execution-plane/connector-run-authority',
      plugin: authority.plugin
    });
    localConnectionPreparation = new ConnectorToolPreparation({
      store: connectorRuns.store,
      invocation: authority.invocationOf,
      principalOf: authority.principalOf
    });
    localConnectionInteractions = new ConnectorConnectionInteractions({
      store: connectorRuns.store,
      ledger: new SqliteRunLedgerPort(database),
      invocation: authority.invocationOf,
      principalOf: authority.principalOf,
      actorActive: connectionActorActive
    });
    localConnectorTarget = new ConnectorToolTarget({
      store: connectorRuns.store,
      connections: () => connections,
      connectionInvocation: authority.invocationOf,
      connectionPrincipalOf: (facts) => authority.principalOf(facts.runId),
      validateInstalledBinding: (context) => httpApplicationExecution!.validate(context)
    });
    if (appStoreCredentialAuthority && options.hostProfile !== 'mobile') {
      const owner = await owners.current();
      if (!owner) throw new Error('local_owner_required');
      const mounted = runtime.context.connections;
      const provider = mounted.registry.providerOf('http-request'),
        connector = mounted.registry.connectorOf('http-request');
      const target = localConnectorTarget;
      const incarnation = newEntityId();
      let active = true;
      runtime.context.effect(() => () => {
        active = false;
      });
      installedHttpRuntime = runtime.context.appStore.attachHttpHost({
        owner: { kind: 'local-owner', id: owner.ownerId },
        target: { kind: 'local-device', host: 'desktop', hostId: owner.deviceId },
        probe: async () => {
          const current = await owners.current();
          const entry = runtime.composition
            .snapshot()
            .find((row) => row.id === 'keeco-connectors-http-request');
          if (
            !active ||
            !current ||
            current.ownerId !== owner.ownerId ||
            current.deviceId !== owner.deviceId ||
            !entry?.active ||
            entry.name !== '@keeco/plugins/builtin/connectors/http-request/connector' ||
            runtime.context.connections !== mounted ||
            !mounted.available ||
            !mounted.invocation ||
            !provider ||
            !connector ||
            mounted.registry.providerOf('http-request') !== provider ||
            mounted.registry.connectorOf('http-request') !== connector ||
            localConnectorTarget !== target ||
            !target.canExecute('connector.http-request.get') ||
            !target.canExecute('connector.http-request.post')
          )
            throw new Error('app_store_host_unavailable');
          return { incarnation, version: connector.version };
        },
        credential: async (requested, itemId, secretRef) => {
          const reference = await appStoreCredentialAuthority!.resolve(requested, {
            itemId,
            configurationKey: 'credential',
            secretRef
          });
          return {
            secretRef: reference.id,
            connectionId: reference.recordId,
            tenantId: reference.tenantId
          };
        }
      });
    }
  }
  const readConnectionToken = (request: FastifyRequest): string | null => {
    const header = request.headers.authorization;
    return typeof header === 'string' && header.startsWith('Bearer ')
      ? header.slice('Bearer '.length)
      : readSessionToken(request.headers.cookie, config.identity.cookieName);
  };
  // UI static root (A05 desktop protocol): an injected packaged-host root
  // wins; otherwise BOTH layouts the entry can serve are probed, packaged
  // first — the tighter relationship. Compiled to
  // <resources>/backend/apps/api/dist in a packaged host, four levels up is
  // <resources> and the electron-builder extraResources drop lands exactly
  // <resources>/dist/client. Compiled to <repo>/apps/api/dist in a bare
  // repo, four levels up overshoots into the repo's PARENT, so the bare
  // form is three levels up: <repo>/dist/client (build:client's output —
  // A05 2026-10-18 static finding: probing only the packaged depth left a
  // built bare-repo host JSON-only and the desktop dev renderer probe
  // failing `desktop_renderer_missing` despite a built client). Neither
  // candidate carrying an index.html keeps the host honestly JSON-only.
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const staticRootCandidates = [
    resolvePath(moduleDir, '../../../../dist/client'),
    resolvePath(moduleDir, '../../../dist/client')
  ];
  const staticRoot =
    options.staticRoot ??
    staticRootCandidates.find((candidate) => existsSync(join(candidate, 'index.html')));
  const calendarProductApps = resolveCalendarProductApps(config.calendarConnections);
  const bootstrapProofs = new LocalBootstrapProofs();
  const app = createLocalHttpApp({
    ...(config.downloadPublisher ? { downloadPublisher: config.downloadPublisher } : {}),
    bootstrapProofs,
    loggingLevel: config.logging.level,
    host: '127.0.0.1',
    origin: config.identity.localOrigin!,
    ...(calendarProductApps.outlook
      ? {
          callbackOrigins: [
            {
              origin: config.identity.localOrigin!.replace('127.0.0.1', 'localhost'),
              path: '/integrations/meeting-agenda/outlook/callback'
            }
          ]
        }
      : {}),
    cookie: { name: config.identity.cookieName, secure: config.identity.cookieSecure },
    status,
    owners,
    resolveActor,
    ...(config.dev?.ui ? { devUi: config.dev.ui } : {}),
    ...(staticRoot === undefined ? {} : { staticRoot })
  });
  for (const warning of configurationDeprecations(config)) app.log.warn(warning);
  registerCordisAdmission(app, () => runtime.healthIssues());
  const managementStores = await managementStorage({ engine: 'sqlite', database });
  await ensureApplicationLoginHost(managementStores.loginHosts, config.identity.localOrigin!);
  const managementAuthority = new LocalOwnerManagementAuthority(
    () => owners.current(),
    async () =>
      (await managementStores.tenants.list({ status: 'active' })).map((tenant) => ({
        id: String(tenant.id),
        name: String(tenant.name)
      }))
  );
  if (options.hostProfile !== 'mobile') {
    const management = new ManagementSessionService(
      await SqliteHostManagementSessionStore.open(database),
      managementAuthority
    );

    await runtime.composition.mount(
      tagsRegistration({
        ...managementStores.tags,
        permission: {
          authorize: async ({ permission }) => {
            const scope = managementRequestContext.getStore()?.scope;
            return scope && (await management.permits(scope, permission)) ? 'allow' : 'deny';
          }
        }
      })
    );
    registerManagementApplication(app, {
      ops: managementStores.ops,
      usage: {
        store: managementStores.usage,
        resolveActor: (request) => {
          const scope = managementRequestContext.getStore()?.scope;
          const actor = scope ?? request.localActor;
          return actor ? { id: actor.userId, tenantId: actor.tenantId } : null;
        },
        authorize: async (actor, permission) => {
          if (permission === 'usage.view_self') {
            const owner = await owners.current();
            return owner?.userId === actor.id && owner.tenantId === actor.tenantId;
          }
          const scope = managementRequestContext.getStore()?.scope;
          return (
            !!scope &&
            scope.userId === actor.id &&
            scope.tenantId === actor.tenantId &&
            management.permits(scope, permission)
          );
        },
        authorizePlatform: async (userId) => {
          const scope = managementRequestContext.getStore()?.scope;
          return (
            !!scope &&
            scope.userId === userId &&
            scope.tenantId === '' &&
            management.permits(scope, 'tenant.manage')
          );
        }
      },
      databaseMonitor: managementStores.databaseMonitor,
      audit: managementStores.audit,
      enterpriseAuth: managementStores.enterpriseAuth,
      teams: managementStores.teams,
      directory: managementStores.directory,
      monthly: managementStores.monthly,
      branding: managementStores.branding,
      loginHosts: { store: managementStores.loginHosts, secrets: () => secrets.box() },
      tags: {
        service: runtime.context.tags.tags,
        resolveActor: (request) => request.localActor ?? null
      },
      credentials: {
        ...hostManagementAuthentication(owners, config.identity.cookieName, (scope) =>
          managementAuthority.permits(scope, 'workspace.access')
        ),
        service: management,
        cookie: { name: config.identity.cookieName, secure: config.identity.cookieSecure }
      },
      tenants: {
        store: managementStores.tenants,
        resolveActor: () => managementRequestContext.getStore()?.scope ?? null,
        authorize: async (_actor, permission) => {
          const scope = managementRequestContext.getStore()?.scope;
          return !!scope && management.permits(scope, permission);
        },
        authorizePlatform: async (_actor, permission) => {
          const scope = managementRequestContext.getStore()?.scope;
          return !!scope && scope.tenantId === '' && management.permits(scope, permission);
        }
      }
    });
  }
  // 2026-10-30 设计 §4.1/§6：本机所有者主体 + 新连接面 + /auth/local-host。
  // 仅解析受信宿主的所有者事实；不创建客户端账号。
  await runtime.composition.mount({
    name: '@keeco/identity/local-owner-principal',
    plugin: createLocalOwnerPrincipalPlugin({
      owner: async () => {
        const actor = await resolveActor();
        const owner = await owners.current();
        if (!actor?.ownerId || !owner || actor.ownerId !== owner.ownerId) return null;
        return {
          ownerId: actor.ownerId,
          deviceId: owner.deviceId,
          deviceName: owner.deviceName,
          scope: { tenantId: actor.tenantId, userId: actor.userId }
        };
      },
      accountLinks: async () => {
        const owner = await owners.current();
        return owner ? (await owners.view(owner)).accountLinks : [];
      }
    })
  });
  {
    const principalService = runtime.context.principal;
    const keecoPrincipalOf = (request: FastifyRequest): Principal | null => {
      const cached = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
      return cached ?? null;
    };
    app.addHook('onRequest', async (request: FastifyRequest) => {
      const address = request.socket.remoteAddress ?? '';
      const facts = {
        url: request.url,
        method: request.method,
        headers: request.headers,
        loopback:
          address === '127.0.0.1' ||
          address === '::1' ||
          address === '::ffff:127.0.0.1' ||
          address === '',
        trustedHostChannel:
          typeof request.headers['x-keeco-host-channel'] === 'string'
            ? (request.headers['x-keeco-host-channel'] as string)
            : null,
        remoteAddress: address || null
      };
      const resolved = request.localActor
        ? await principalService.resolve(facts).catch(() => null)
        : null;
      (request as { keecoPrincipal?: Principal | null }).keecoPrincipal = resolved;
    });
    registerConnectionsV1Routes(app, {
      connections: runtime.context.connections,
      principalOf: keecoPrincipalOf,
      legacyList: async (scope) => {
        const rows = await connections.listServices(scope.tenantId, scope.userId);
        return rows as unknown as Record<string, unknown>[];
      }
    });
    registerAppStoreCredentialRoutes(app, {
      authority: () => appStoreCredentialAuthority,
      principalOf: keecoPrincipalOf
    });
  }
  // 取代 /auth/local-default 的宿主边界事实（§6）：回环/受信通道内的
  // 前端引导时获取当前主体视图；未引导完成时如实 401。
  const localOwnerView = async (request: FastifyRequest) => {
    const principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal ?? null;
    if (!principal) return null;
    return runtime.context.principal.view(principal).catch(() => null);
  };
  app.addHook('onClose', () => commandPlugins.close());
  app.addHook('onClose', () => sandbox.close());
  const readPerformance = createLocalPerformanceReader(layout);
  app.get('/api/v1/system/local-performance', async (request, reply) => {
    if (!request.localActor?.ownerId) return reply.code(401).send();
    return readPerformance();
  });
  registerApplicationRoutes(app, {
    inspectDefinition: async (definition) => {
      const issues = declarativeApplicationIssues(definition);
      const host = options.hostProfile === 'mobile' ? 'mobile' : 'desktop';
      if (!definition.requirements.hosts.includes(host)) issues.push('此应用不支持当前设备。');
      if (issues.length)
        throw new AppPackageError('app_package_invalid', 'components', issues.join(' '));
    },
    prepareConnections: async (owner, installationId) => {
      const current = await owners.current();
      if (!current || owner.kind !== 'local-owner' || owner.id !== current.ownerId)
        throw new ApplicationError('app_forbidden');
      const installation = await applications.installations.get(owner, installationId);
      if (!installation) throw new ApplicationError('app_not_found');
      const version = await applications.catalog.getVersion(
        owner,
        installation.appId,
        installation.requestedVersionId
      );
      if (version?.definition.components.some((component) => component.driver === 'agent-adapter'))
        await runtime.context.personalLocalRuns?.agent();
    },
    sessionCapabilities: async (owner, capabilities) => {
      const current = await owners.current();
      if (!current || owner.kind !== 'local-owner' || owner.id !== current.ownerId)
        throw new ApplicationError('app_forbidden');
      // Initializes the existing execution registry without issuing a model call.
      await runtime.context.personalLocalRuns?.agent();
      await applicationExecution?.refresh();
      return Promise.all(
        capabilities.map(async (capability) => {
          const source =
            capability.kind === 'instruction'
              ? null
              : await applications.resolveCapability(
                  owner,
                  capability.installationId,
                  capability.installationRevisionId,
                  capability.id
                );
          const agent = source ? applicationAgents.metadata(source) : null;
          return !['available', 'authorization-required'].includes(capability.availability.state) ||
            (capability.kind === 'instruction' && !!applicationSessions) ||
            (agent && localTools?.canExecute(agent.id)) ||
            applicationExecution?.target.canExecute(`app.${capability.id}`)
            ? capability
            : {
                ...capability,
                availability: {
                  state: 'unavailable' as const,
                  reason: '此应用尚未提供可在当前会话中执行的功能。'
                }
              };
        })
      );
    },
    mcp: () => applicationMcp,
    publish: async (service, owner, appId, versionId, expectedRevision) => {
      await admitDeclarativeApplicationVersion(service, owner, appId, versionId);
      return service.catalog.publish(owner, appId, versionId, expectedRevision);
    },
    service: () => runtime.context.get('appStore')?.applications,
    target: async (owner) => {
      const current = await owners.current();
      if (!current || owner.kind !== 'local-owner' || owner.id !== current.ownerId) return null;
      return {
        kind: 'local-device',
        host: options.hostProfile === 'mobile' ? 'mobile' : 'desktop',
        hostId: current.deviceId
      };
    }
  });
  registerAppStoreRoutes(app, {
    external: () => runtime.context.get('appStore')?.externalPublication,
    service: () => runtime.context.appStore?.management,
    preparationTarget: async (owner, host) => {
      const current = await owners.current();
      const actualHost = options.hostProfile === 'mobile' ? 'mobile' : 'desktop';
      if (
        !current ||
        owner.kind !== 'local-owner' ||
        owner.id !== current.ownerId ||
        host !== actualHost
      )
        return null;
      return { kind: 'local-device', host: actualHost, hostId: current.deviceId };
    },
    initialize: async (owner) => {
      const source = runtime.context.appStore?.nativeSource;
      if (!source) throw new Error('app_store_unavailable');
      return source.initialize(owner);
    }
  });
  registerLocalProductRoutes(app, {
    brandingAvailable: options.hostProfile !== 'mobile',
    monitor: runtime.monitor,
    cookieName: config.identity.cookieName,
    asrAvailable: secrets !== null,
    creatorAvailable: secrets !== null && Boolean(runtime.context.personalLocalRuns),
    optimizationAvailable: secrets !== null && Boolean(runtime.context.personalLocalRuns),
    agentsAvailable: secrets !== null && Boolean(runtime.context.personalLocalRuns)
  });
  if (secrets) {
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/speech',
      plugin: createSpeechPlugin({ secrets })
    });
    const speechCatalog = runtime.context.personalLocalModelCatalog.catalog;
    const speechModels = new CatalogSpeechModels({
      ...(options.speechModelDial ? { dial: options.speechModelDial } : {}),
      ...(await localModelGovernance(database)),
      store: speechCatalog,
      policy: new PersonalLocalModelAccessPolicy(speechCatalog, async (principal) => [principal]),
      credentials: new ProviderCredentialResolver(await secrets.box())
    });
    await mountLocalAsr(app, {
      validateLegacyStream: async (actor) => {
        if (
          (await speechCatalog.getSecurityPolicy((actor.modelPrincipal ?? actor).tenantId))
            .dlpEnabled
        )
          throw new AsrError(
            'asr_invalid',
            '此转写资源启用了内容检查，实时音频暂不支持该检查，已停止向模型发送。'
          );
      },
      models: {
        list: async (actor) => [
          ...(await speechModels.list(actor)),
          ...(await connectedModels.speechModels(actor))
        ],
        open: async (actor, modelId) =>
          (
            await runtime.context.speech.ownStream(async () => ({
              client: await (modelId.startsWith('connected/')
                ? connectedModels.openSpeech(actor, modelId)
                : speechModels.open(actor, modelId))
            }))
          ).client
      },
      service: () => runtime.context.speech,
      cookieName: config.identity.cookieName,
      resolve: (token) => owners.resolve(token)
    });
  }
  // P1 repair (A02 request 3, 2026-10-18): the one-shot legacy-plaintext
  // sweep over the outbound registry. Idempotent and per-row CAS-guarded
  // (sealed rows are never rewritten, a crash mid-run converges on the next
  // boot), audited one row at a time, and it deletes nothing: the plaintext
  // is replaced by the authenticated ciphertext of the SAME secret. Failures
  // do not abort the host — the affected rows keep refusing
  // OUTBOUND_CREDENTIAL_UNSEALED until a later boot seals them, which is the
  // honest state, never a plaintext read.
  if (outboundSealer !== undefined) {
    try {
      const sealedLegacy = await deviceTrust.sealLegacyOutboundCredentials();
      if (sealedLegacy.sealed > 0)
        app.log.info(
          { sealed: sealedLegacy.sealed, alreadySealed: sealedLegacy.alreadySealed },
          'outbound credentials sealed under the active host key'
        );
    } catch (error) {
      app.log.warn({ err: error }, 'outbound credential sealing migration deferred');
    }
  }
  // A2 execution pump (user priority ④, 2026-10-18): the single-flight pass
  // that makes the bound ledger LIVE without the cloud's HTTP submission
  // loop — recover (crash-window replay) then dispatchReady (claim ready
  // runs and hand their model-call intents to the bound target), one pass at
  // a time, fault-isolated per phase. The service wraps the LAZY agent:
  // before first bootstrap agent() answers null and the pass counts zero —
  // honest idling, never a fabricated dispatch. The timer unrefs so a bare
  // CLI host still exits; the immediate kick converges restart recovery
  // without waiting a full interval. No session-scheduler lane yet — this
  // host's submissions go through admission synchronously.
  let executionPump: ReturnType<typeof createPersonalLocalExecutionPump> | undefined;
  if (options.admissionRuns === true && runtime.context.personalLocalRuns) {
    const runs = runtime.context.personalLocalRuns;
    executionPump = createPersonalLocalExecutionPump({
      service: {
        recover: async (limit) => {
          await localWorkflows?.pump();
          const agent = await runs.agent();
          return agent === null ? 0 : agent.recover(limit);
        },
        dispatchReady: async (limit) => {
          const agent = await runs.agent();
          return agent === null ? 0 : agent.dispatchReady(limit);
        }
      },
      onError: (error, phase) =>
        app.log.warn(error, `personal-local execution pump ${phase} pass failed`)
    });
    // Start only after tool owners and the bridge are mounted below.
    // Early recovery would cache a model-only submission authority on restart.
  }
  // Shared tool owners, account authorization, and harness execution all use
  // this SQLite owner. Only dependencies actually mounted here are advertised.
  const projects = await SqliteProjects.open(database);
  const projectsOwner = (await owners.current())!;
  const projectsMapping = await findNativeProjectsApplication(runtime.context.appStore.catalog, {
    kind: 'local-owner',
    id: projectsOwner.ownerId
  });
  if (!projectsMapping) throw new Error('projects_application_mapping_required');
  const projectsIncarnation = newEntityId();
  if (options.hostProfile !== 'mobile')
    runtime.context.appStore.attachProjectsHost({
      owner: { kind: 'local-owner', id: projectsOwner.ownerId },
      target: { kind: 'local-device', host: 'desktop', hostId: projectsOwner.deviceId },
      async probe() {
        const current = await owners.current();
        const entry = runtime.composition
          .snapshot()
          .find((row) => row.id === 'personal-local-sessions');
        if (
          !localPermissions ||
          !current ||
          current.ownerId !== projectsOwner.ownerId ||
          current.deviceId !== projectsOwner.deviceId ||
          runtime.context.personalLocalSessions !== sessions ||
          !entry?.active ||
          runtime.composition.healthIssues(['personal-local-sessions']).length
        )
          throw new Error('app_store_host_unavailable');
        await database.query('SELECT id FROM projects LIMIT 0');
        return {
          entryId: entry.id,
          name: entry.name,
          version: '0.1.0',
          abi: 'keeco-projects-local-v1',
          incarnation: projectsIncarnation
        };
      }
    });
  const todoAuthority = localTodosAuthority({
    applications: runtime.context.appStore.applications,
    authorization: runtime.context.authorization,
    owner: () => owners.current(),
    policy: async (ownerId, capability, action) => {
      const actor = await resolveActor();
      if (!localPermissions || !actor || actor.ownerId !== ownerId)
        throw Object.assign(new Error('待办权限服务暂不可用。'), { statusCode: 503 });
      return localPermissions.withApplicationPolicy(actor.userId, capability, action);
    }
  });
  const todoService = await PersonalTodos.sqlite(database, todoAuthority.admission);
  await runtime.composition.mount({
    name: '@keeco/plugins/builtin/personal-todos',
    plugin: createPersonalTodosPlugin(todoService, todoAuthority.evaluator)
  });
  const todoOwner = (await owners.current())!;
  const todoDriver = todoApplicationDriver({
    service: () => runtime.context.personalTodos,
    async probe() {
      const owner = await owners.current();
      const entry = runtime.composition.snapshot().find((row) => row.id === 'keeco-personal-todos');
      if (
        !owner ||
        owner.ownerId !== todoOwner.ownerId ||
        owner.deviceId !== todoOwner.deviceId ||
        runtime.context.personalTodos !== todoService ||
        !entry?.active ||
        entry.name !== '@keeco/plugins/builtin/personal-todos' ||
        runtime.composition.healthIssues(['keeco-personal-todos']).length
      )
        throw new Error('app_store_host_unavailable');
      await todoService.probe();
    }
  });
  registerPersonalTodoRoutes(app, {
    service: todoService,
    withMeetingAction: (...args) => meetings.withAction(...args),
    reminders: true,
    subjectId: (request) => request.localActor?.ownerId,
    invocation: (request) => {
      const principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
      return principal?.kind === 'local-owner' ? { kind: 'human', principal } : null;
    }
  });
  const directoryMapping = await findNativeDirectoryApplication(runtime.context.appStore.catalog, {
    kind: 'local-owner',
    id: todoOwner.ownerId
  });
  if (!directoryMapping) throw new Error('directory_application_mapping_required');
  if (options.hostProfile !== 'mobile') {
    const directoryAuthority = localDirectoryAuthority({
      appStore: runtime.context.appStore,
      authorization: runtime.context.authorization,
      owner: () => owners.current(),
      policy: async (ownerId, capability, action) => {
        const actor = await resolveActor();
        if (!localPermissions || !actor || actor.ownerId !== ownerId)
          throw Object.assign(new Error('通讯录权限服务暂不可用。'), {
            statusCode: 503,
            applicationPublicMessage: '通讯录权限服务暂不可用。'
          });
        return localPermissions.withApplicationPolicy(actor.userId, capability, action);
      }
    });
    const contacts = await PersonalContacts.sqlite(database, directoryAuthority.admission);
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/directory',
      plugin: createPersonalContactsPlugin(contacts, directoryAuthority.evaluator)
    });
    runtime.context.appStore.attachDirectoryHost({
      owner: { kind: 'local-owner', id: todoOwner.ownerId },
      target: { kind: 'local-device', host: 'desktop', hostId: todoOwner.deviceId },
      async probe() {
        const owner = await owners.current();
        const entry = runtime.composition
          .snapshot()
          .find((row) => row.id === 'keeco-personal-contacts');
        if (
          !localPermissions ||
          !owner ||
          owner.ownerId !== todoOwner.ownerId ||
          owner.deviceId !== todoOwner.deviceId ||
          runtime.context.personalContacts !== contacts ||
          !entry?.active ||
          runtime.composition.healthIssues(['keeco-personal-contacts']).length
        )
          throw new Error('app_store_host_unavailable');
        return { entryId: entry.id, name: entry.name, ...(await contacts.probe()) };
      }
    });
    registerPersonalContactRoutes(app, {
      service: contacts,
      resolve: async (request) => {
        const principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
        return principal?.kind === 'local-owner'
          ? { ownerId: principal.ownerId, invocation: { kind: 'human', principal } }
          : null;
      }
    });
  }
  const companion = new H2hService(runtime.context, null, config.runtime.workspaceId, {
    sessions: new SqlitePersonalCompanion(database, sessions.store, config.runtime.workspaceId),
    policy: companionPolicyReader(
      async (sql, values) => (await database.query(sql, values)).rows,
      'local-owner'
    )
  });
  runtime.agentContext.addContributor(companion.context);
  const notificationAuthority = localNotificationsAuthority({
    applications: runtime.context.appStore.applications,
    authorization: runtime.context.authorization,
    owner: () => owners.current(),
    policy: async (ownerId, capability, action) => {
      const actor = await resolveActor();
      if (!localPermissions || !actor || actor.ownerId !== ownerId)
        throw Object.assign(new Error('通知权限服务暂不可用。'), { statusCode: 503 });
      return localPermissions.withApplicationPolicy(actor.userId, capability, action);
    }
  });
  const { service: notifications, producer: notificationProducer } = NotificationService.managed(
    await SqliteNotificationStore.open(database),
    notificationAuthority.admission,
    async () => {
      await database.query('SELECT id FROM app_notifications LIMIT 0');
    }
  );
  await runtime.composition.mount({
    name: '@keeco/plugins/builtin/notifications',
    plugin: createNotificationsPlugin(notifications, notificationAuthority.evaluator)
  });
  const applicationOwnerIdentity = { kind: 'local-owner' as const, id: todoOwner.ownerId };
  const applicationHostTarget = {
    kind: 'local-device' as const,
    host: options.hostProfile === 'mobile' ? ('mobile' as const) : ('desktop' as const),
    hostId: todoOwner.deviceId
  };
  const applications = runtime.context.appStore.applications;
  const connectionAuthority = applicationConnectionAuthority({
    core: connectionCoreStore,
    host: () => runtime.context.connections,
    principal: async (actor) => {
      const current = await owners.current();
      if (actor.kind !== 'local-owner' || !current || current.ownerId !== actor.id) return null;
      const proof = await localExecutionPrincipal(current);
      return {
        ...proof.localOwnerAuthentication,
        kind: 'local-owner',
        scope: { tenantId: current.tenantId, userId: current.userId }
      };
    }
  });
  for (const adapter of ['mcp', 'http-request', 'feishu'])
    applications.attachConnectionAuthority('keeco.connections', adapter, connectionAuthority);
  const notificationDriver = notificationApplicationDriver({
    service: () => runtime.context.notifications,
    async probe() {
      const owner = await owners.current();
      const entry = runtime.composition.snapshot().find((row) => row.id === 'keeco-notifications');
      if (
        !owner ||
        owner.ownerId !== todoOwner.ownerId ||
        owner.deviceId !== todoOwner.deviceId ||
        runtime.context.notifications !== notifications ||
        !entry?.active ||
        entry.name !== '@keeco/plugins/builtin/notifications' ||
        runtime.composition.healthIssues(['keeco-notifications']).length
      )
        throw new Error('app_store_host_unavailable');
      await notifications.probe();
    }
  });
  let withApplicationBrowser:
    | (<T>(
        input: ApplicationEngineCall,
        task: (page: unknown, assertCurrent: () => Promise<void>) => Promise<T>
      ) => Promise<T>)
    | undefined;
  let kleinApplications: KleinApplicationHost | undefined;
  let appweaveApplications: AppWeaveApplicationHost | undefined;
  let applicationProjectSource:
    | ((
        input: ApplicationEngineCall,
        value: unknown
      ) => Promise<{ projectId: string; root: string }>)
    | undefined;
  const applicationPrograms: Record<string, import('@keeco/protocol-mcp').ApprovedMcpExecutable> =
    Object.fromEntries(
      (config.mcp?.executables ?? []).map((entry) => [
        entry.id,
        { entry: entry.entry, args: entry.args }
      ])
    );
  const applicationEngineRegistrations = new Map<
    string,
    import('./application-engine-bridge.js').ApplicationEngineRegistration
  >(
    (config.mcp?.executables ?? []).flatMap((entry) =>
      entry.hostAdapter ? [[entry.id, entry.hostAdapter] as const] : []
    )
  );
  const applicationNetwork = new SafeWebTransport({
    proxyMode: config.websearch.proxyMode,
    proxyUrl: config.websearch.proxyUrl,
    noProxy: config.websearch.noProxy,
    resolver: new DNSAddressResolver(config.websearch.dnsServers),
    ...(options.hostKey?.resolveSystemProxy
      ? {
          systemProxy: async (url: string) =>
            (await options.hostKey!.resolveSystemProxy!(url)).proxyUrl
        }
      : {})
  });
  app.addHook('onClose', () => applicationNetwork.close());
  const applicationEngines =
    options.hostProfile === 'mobile'
      ? undefined
      : new ApplicationEngineBridge({
          registrations: applicationEngineRegistrations,
          evidenceDirectory: join(layout.root, 'application-engine-evidence'),
          onError: (error) =>
            app.log.warn({ code: applicationHostErrorCode(error) }, 'application engine failed'),
          withHost: async (input, registration, task) => {
            const p = input.invocation.principal;
            const owner = await owners.current();
            if (
              !owner ||
              p.subjectKind !== 'user' ||
              p.tenantId !== owner.tenantId ||
              p.subjectId !== owner.userId
            )
              throw new Error('app_host_owner_required');
            const actor = { tenantId: owner.tenantId, userId: owner.userId };
            const guard = <T>(work: () => Promise<T>): Promise<T> => {
              if (!applicationExecution) throw new Error('app_host_authority_unavailable');
              return applicationExecution.withInvocationGuard(input.invocation, work);
            };
            const briefContext = createApplicationBriefContext({
              items: async () => {
                const run = await runtime.context.personalLocalRuns?.store.getRun(
                  input.invocation.runId
                );
                if (
                  !run ||
                  !input.invocation.sessionId ||
                  run.sessionId !== input.invocation.sessionId
                )
                  throw new Error('app_host_brief_scope_denied');
                const items: import('@keeco/contracts').SessionItemView[] = [];
                let afterSeq = 0;
                for (let page = 0; page < 10; page++) {
                  const batch = await sessions.store.listItems(actor, input.invocation.sessionId, {
                    afterSeq,
                    limit: 1000
                  });
                  items.push(
                    ...batch.filter((item) => {
                      const payload = item.payload as { timelineAt?: string };
                      return (
                        payload.timelineAt &&
                        Date.parse(payload.timelineAt) <= new Date(run.createdAt).getTime()
                      );
                    })
                  );
                  if (batch.length < 1000) return items;
                  afterSeq = Math.max(...batch.map((item) => Number(item.throughCursor)));
                }
                throw new Error('app_host_brief_context_limit');
              },
              read: async (id) => {
                await input.assertCurrent();
                const metadata = await sessionAttachments.metadata(actor, id);
                if (metadata.sizeBytes > 4000000) throw new Error('app_host_artifact_size_limit');
                const result = await sessionAttachments.read(actor, id);
                await input.assertCurrent();
                return result;
              }
            });
            return task(
              createApplicationHostCapabilities({
                input,
                registration,
                network: applicationNetwork,
                artifactContext: () => briefContext.context(),
                readArtifact: (id) => briefContext.read(id),
                speech: (value) =>
                  synthesizeApplicationSpeech(value, {
                    configuration: registration.configuration,
                    signal: input.signal,
                    assertCurrent: input.assertCurrent
                  }),
                projectSource: async (value) => {
                  if (
                    !kleinApplications?.isProducer(input.executableId) ||
                    !applicationProjectSource
                  )
                    throw new Error('app_host_project_source_unavailable');
                  return applicationProjectSource(input, value);
                },
                validateApplication: async (value) => {
                  if (!kleinApplications?.isProducer(input.executableId))
                    throw new Error('app_host_package_authoring_unavailable');
                  return kleinApplications.validate(value);
                },
                installApplication: async (value) => {
                  if (appweaveApplications?.isProducer(input.executableId)) {
                    const command = z
                      .strictObject({
                        package: appPackageUploadSchema,
                        expectedArtifactDigest: z.string()
                      })
                      .parse(value);
                    return appweaveApplications.installGenerated({
                      ...command,
                      assertCurrent: input.assertCurrent
                    });
                  }
                  if (
                    !kleinApplications?.isProducer(input.executableId) ||
                    !applicationProjectSource ||
                    !withApplicationBrowser
                  )
                    throw new Error('app_host_package_authoring_unavailable');
                  const command = z
                    .strictObject({
                      package: appPackageUploadSchema,
                      projectId: z.string(),
                      resourceId: z.string(),
                      expectedArtifactDigest: z.string(),
                      toolchain: z.strictObject({
                        compilerRoot: z.string(),
                        runtimeRoot: z.string(),
                        python: z.string()
                      })
                    })
                    .parse(value);
                  if (command.resourceId !== input.arguments.resourceId)
                    throw new Error('app_engine_resource_changed');
                  const source = await applicationProjectSource(input, {
                    projectId: command.projectId
                  });
                  return withApplicationBrowser(input, async (page, check) => {
                    const origin = new URL((page as { url(): string }).url());
                    if (!['http:', 'https:'].includes(origin.protocol))
                      throw new Error('app_engine_website_required');
                    return kleinApplications!.installGenerated({
                      ...command,
                      sourceRoot: source.root,
                      origin: origin.origin,
                      assertCurrent: async () => {
                        await check();
                        await applicationProjectSource!(input, { projectId: command.projectId });
                      }
                    });
                  });
                },
                guard,
                onOperation: (operation, phase, elapsedMs) =>
                  app.log.info(
                    { callId: input.invocation.callId, operation, phase, elapsedMs },
                    'application host operation'
                  ),
                progress: async ({ stage, message }) => {
                  const invocation = input.invocation;
                  const run = await runtime.context.personalLocalRuns?.store.getRun(
                    invocation.runId
                  );
                  if (!run || !invocation.sessionId || run.sessionId !== invocation.sessionId)
                    throw new Error('app_host_progress_scope_denied');
                  const eventId = newEntityId();
                  await sessions.store.appendEvents(actor, invocation.sessionId, [
                    {
                      eventId,
                      type: 'application.progress',
                      source: { kind: 'run', id: invocation.runId, eventId },
                      actor: { type: 'service', id: 'application-host' },
                      cause: { runId: invocation.runId, callId: invocation.callId },
                      itemId: `application-progress:${invocation.callId}`,
                      audience: 'members',
                      payload: {
                        runId: invocation.runId,
                        callId: invocation.callId,
                        stage,
                        text: message
                      },
                      occurredAt: new Date()
                    }
                  ]);
                },
                deliver: async ({ title, text, artifactId, evidenceId, partial, mediaType }) => {
                  const invocation = input.invocation;
                  const run = await runtime.context.personalLocalRuns?.store.getRun(
                    invocation.runId
                  );
                  if (!run || !invocation.sessionId || run.sessionId !== invocation.sessionId)
                    throw new Error('app_host_delivery_scope_denied');
                  const eventId = newEntityId();
                  const now = new Date();
                  const application = await applications.installationDetail(
                    applicationOwnerIdentity,
                    input.installationId
                  );
                  await sessions.store.appendEvents(actor, invocation.sessionId, [
                    {
                      eventId,
                      type: 'application.delivery',
                      source: { kind: 'run', id: invocation.runId, eventId },
                      actor: { type: 'service', id: 'application-host' },
                      cause: { runId: invocation.runId, callId: invocation.callId },
                      itemId: `application-delivery:${invocation.callId}`,
                      audience: 'members',
                      payload: {
                        runId: invocation.runId,
                        callId: invocation.callId,
                        text,
                        title,
                        applicationDelivery: {
                          name: application.version.definition.meta.name,
                          artifactId,
                          evidenceId,
                          partial,
                          ...(mediaType ? { mediaType } : {})
                        },
                        status: 'succeeded',
                        conversation: {
                          version: 1,
                          kind: 'document',
                          role: 'result',
                          status: 'succeeded',
                          title,
                          runId: invocation.runId,
                          startedAt: now.toISOString(),
                          endedAt: now.toISOString()
                        }
                      },
                      occurredAt: now
                    }
                  ]);
                },
                onError: (operation, error) =>
                  app.log.warn(
                    {
                      operation,
                      code: applicationHostErrorCode(error)
                    },
                    'application host port failed'
                  ),
                model: async (request) => {
                  const invocation = input.invocation;
                  if (!invocation.modelIdentifier || !invocation.modelSemanticDigest)
                    throw new Error('app_host_model_required');
                  const governance = {
                    ...(await localModelGovernance(database)),
                    goalBudget: createGoalModelBudgetResolver({
                      runs: {
                        getRun: async (id) =>
                          runtime.context.personalLocalRuns?.store.getRun(id) ?? null
                      },
                      admission: runtime.context.personalLocalSessions.admission,
                      goals: runtime.context.personalLocalSessions.store
                    })
                  };
                  if (isConnectedModel(invocation.modelIdentifier))
                    return connectedModels.generateAuxiliary(
                      actor,
                      invocation.modelIdentifier,
                      invocation.modelSemanticDigest,
                      request,
                      invocation,
                      governance
                    );
                  const catalog = catalogServices.get()?.catalog;
                  if (!catalog || !secrets) throw new Error('app_host_model_unavailable');
                  const call = createGovernedAdHocModelCall({
                    ...governance,
                    store: catalog,
                    policy: new PersonalLocalModelAccessPolicy(catalog, async (principal) => [
                      principal
                    ]),
                    credentials: new ProviderCredentialResolver(await secrets.box()),
                    ...(delegationBilling.billing ? { wrap: delegationBilling.billing.wrap } : {})
                  });
                  return call({
                    ...actor,
                    modelIdentifier: invocation.modelIdentifier,
                    ...(invocation.modelCatalogId
                      ? { modelCatalogId: invocation.modelCatalogId }
                      : {}),
                    expectedModelFingerprint: invocation.modelSemanticDigest,
                    modelOrigin: invocation,
                    generate: { ...request, stream: false }
                  });
                },
                publish: async (artifact) => {
                  if (!localPermissions) throw new Error('app_host_files_unavailable');
                  const admitted = await applications.admittedCapability(
                    { kind: 'local-owner', id: owner.ownerId },
                    'keeco.files',
                    'files.import'
                  );
                  if (!admitted) throw new Error('app_host_files_unavailable');
                  return applications.withUseCommitGuard(admitted, () =>
                    localPermissions!.withApplicationPolicy(
                      actor.userId,
                      'files.import',
                      async () => {
                        await input.assertCurrent();
                        const result = await sessionAttachmentOwner.publish(actor, {
                          id: newEntityId(),
                          name: artifact.name,
                          mediaType: artifact.mime,
                          content: artifact.data
                        });
                        await input.assertCurrent();
                        return { id: result.artifactId!, mime: result.mediaType };
                      }
                    )
                  );
                }
              })
            );
          },
          withBrowser: async (input, task) => {
            if (!withApplicationBrowser) throw new Error('app_engine_browser_unavailable');
            return withApplicationBrowser(input, task);
          }
        });
  if (applicationEngines) app.addHook('onClose', () => applicationEngines.close());
  const applicationMcp =
    options.hostProfile === 'mobile'
      ? undefined
      : new ApplicationMcpRuntime({
          applications,
          ...(applicationEngines ? { engineBridge: applicationEngines } : {}),
          executableTimeoutMs: (id) => applicationEngineRegistrations.get(id)?.timeoutMs,
          authorizeInvocation: (input) =>
            applicationExecution?.authorizeInvocation(input) ?? Promise.resolve(false),
          approvals: await SqliteApplicationMcpApprovals.open(database),
          intents: await SqliteMcpIntentStore.open(database),
          cipher: {
            seal: (...args) => secrets.seal(...args),
            unseal: (...args) => secrets.unseal(...args)
          },
          principal: async (actor) => {
            const current = await owners.current();
            if (actor.kind !== 'local-owner' || !current || current.ownerId !== actor.id)
              return null;
            const proof = await localExecutionPrincipal(current);
            return {
              tenantId: current.tenantId,
              workspaceId: config.runtime.workspaceId,
              subjectId: current.userId,
              subjectKind: 'user',
              source: proof.source
            };
          },
          host: {
            open: async (input) => {
              if (input.connection.transport.kind === 'stdio') {
                await kleinApplications?.validateProgram(input.connection.transport.executableId);
                await appweaveApplications?.validateProgram(
                  input.connection.transport.executableId
                );
              }
              return createNodeProcessHost({ executables: applicationPrograms }).open(input);
            }
          },
          programs: () =>
            Object.keys(applicationPrograms).map((id) => ({
              executableId: id,
              isolationProfile: 'operator-approved'
            })),
          executable: (id, profile) =>
            profile === 'operator-approved' && Object.hasOwn(applicationPrograms, id)
        });
  if (applicationMcp) {
    applications.attachConnectionAuthority('keeco.mcp', 'mcp', applicationMcp.authority);
    app.addHook('onClose', () => applicationMcp.close());
  }
  let externalDiscovery: DesktopExternalAgentDiscovery | undefined;
  const applicationSkills = new ApplicationSkills(applications);
  let externalApplicationTools: import('@keeco/plugins/builtin').BuiltinToolContribution[] = [];
  const applicationAgents = new ApplicationAgentAdapters(async (owner, adapter) => {
    const current = await owners.current();
    const provider = externalAgentProviderSchema.safeParse(adapter);
    if (
      !current ||
      owner.kind !== 'local-owner' ||
      owner.id !== current.ownerId ||
      !provider.success ||
      provider.data === 'kimi-work'
    )
      return null;
    if (!externalDiscovery) return null;
    const tools = externalApplicationTools.filter((tool) =>
      tool.id.startsWith(`external.${provider.data}.`)
    );
    if (!tools.length) return null;
    try {
      const configuration = await externalDiscovery.require(provider.data);
      return { provider: provider.data, revision: executionValueDigest(configuration), tools };
    } catch {
      return null;
    }
  });
  for (const provider of externalAgentProviderSchema.options)
    if (provider !== 'kimi-work')
      applications.attachConnectionAuthority(
        'keeco.external-agents',
        provider,
        applicationAgents.authority
      );
  let filesDriver: ApplicationComponentDriver | undefined;
  let documentsDriver: ApplicationComponentDriver | undefined;
  let dataDriver: ApplicationComponentDriver | undefined;
  applications.attachHost({
    target: applicationHostTarget,
    driver: (component) =>
      component.driver === 'agent-adapter'
        ? applicationAgents.driver
        : component.driver === 'skill'
          ? applicationSkills.driver
          : component.driver === 'mcp'
            ? applicationMcp?.driver
            : component.driver === 'host' && component.service === 'keeco.notifications'
              ? notificationDriver
              : component.driver === 'host' && component.service === 'keeco.todos'
                ? todoDriver
                : component.driver === 'host' && component.service === 'keeco.files'
                  ? filesDriver
                  : component.driver === 'host' && component.service === 'keeco.documents'
                    ? documentsDriver
                    : component.driver === 'host' && component.service === 'keeco.data'
                      ? dataDriver
                      : undefined,
    admit: async (installation, version) => {
      await admitDeclarativeApplicationVersion(
        applications,
        installation.owner,
        installation.appId,
        version.id
      );
    }
  });
  await applications.initialize(applicationOwnerIdentity);
  if (
    applicationMcp &&
    options.hostProfile !== 'mobile' &&
    options.hostKey?.chooseProjectDirectory
  ) {
    kleinApplications = new KleinApplicationHost({
      database,
      applications,
      mcp: applicationMcp,
      owner: applicationOwnerIdentity,
      target: applicationHostTarget,
      directory: join(layout.root, 'klein'),
      programs: applicationPrograms,
      engines: applicationEngineRegistrations,
      ...(options.kleinToolchain ? { toolchain: options.kleinToolchain } : {})
    });
    await kleinApplications.initialize();
  }

  if (applicationMcp && options.hostProfile !== 'mobile') {
    appweaveApplications = new AppWeaveApplicationHost({
      database,
      applications,
      mcp: applicationMcp,
      owner: applicationOwnerIdentity,
      target: applicationHostTarget,
      directory: join(layout.root, 'appweave'),
      programs: applicationPrograms,
      engines: applicationEngineRegistrations,
      ...(options.appweaveToolchain ? { toolchain: options.appweaveToolchain } : {})
    });
    await appweaveApplications.initialize();
  }
  const builtinApplications = await applications.catalog.list(applicationOwnerIdentity);
  const todoApplication = builtinApplications.find((item) => item.key === 'keeco.todos');
  if (!todoApplication) throw new Error('todos_application_missing');
  const notificationApplication = builtinApplications.find(
    (item) => item.key === 'keeco.notifications'
  );
  if (!notificationApplication) throw new Error('notifications_application_missing');
  const filesApplication = builtinApplications.find((item) => item.key === 'keeco.files');
  if (!filesApplication) throw new Error('files_application_missing');
  const documentsApplication = builtinApplications.find((item) => item.key === 'keeco.documents');
  if (!documentsApplication) throw new Error('documents_application_missing');
  const dataApp = builtinApplications.find((item) => item.key === 'keeco.data');
  if (!dataApp) throw new Error('data_application_missing');
  // Unpublished/revoked products retain a policy identity, but never load a historical version.
  for (const item of [todoApplication, notificationApplication]) {
    if (!item.publication.versionId) continue;
    await applications
      .requestInstallation(applicationOwnerIdentity, applicationHostTarget, {
        requestKey: `builtin.${item.key.slice(6)}.${todoOwner.deviceId}`,
        appId: item.id,
        versionId: item.publication.versionId,
        configuration: {}
      })
      .catch((error) => {
        if (!(error instanceof Error) || error.message !== 'app_conflict') throw error;
      });
  }
  let applicationRecovery: Promise<void> | undefined;
  let applicationPulse: Promise<void> | undefined;
  let applicationMaintenanceStopped = false;
  const recoverApplications = () => {
    if (applicationMaintenanceStopped || applicationRecovery) return;
    applicationRecovery = Promise.resolve()
      .then(() => applications.recoverHost(applicationOwnerIdentity, applicationHostTarget))
      .then(async (results) => {
        if (results.some((result) => result.outcome === 'failed'))
          app.log.warn('Application host preparation requires attention.');
        if (!applicationMaintenanceStopped) await applicationExecution?.refresh();
      })
      .catch(() => {
        app.log.warn('Application host recovery failed.');
      })
      .finally(() => {
        applicationRecovery = undefined;
      });
  };
  recoverApplications();
  const applicationHeartbeat = setInterval(() => {
    if (applicationMaintenanceStopped) return;
    // Keep leases alive even while another installation is awaiting its server.
    if (!applicationPulse)
      applicationPulse = Promise.resolve()
        .then(() => applications.heartbeat())
        .then(async () => {
          if (!applicationMaintenanceStopped) await applicationExecution?.refresh();
        })
        .catch(() => {
          app.log.warn('Application host heartbeat requires attention.');
        })
        .finally(() => {
          applicationPulse = undefined;
        });
    recoverApplications();
  }, 10000);
  applicationHeartbeat.unref();
  app.addHook('onClose', async () => {
    applicationMaintenanceStopped = true;
    clearInterval(applicationHeartbeat);
    await Promise.allSettled([applicationPulse, applicationRecovery]);
  });
  registerNotificationRoutes(app, {
    service: notifications,
    resolveActor: (request) => request.localActor ?? null,
    invocation: (request) => {
      const principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
      return principal?.kind === 'local-owner' ? { kind: 'human', principal } : null;
    }
  });
  const stopTodoReminders = startTodoReminderPump(
    async () => {
      const owner = await owners.current();
      if (!owner || owner.ownerId !== todoOwner.ownerId) return;
      const proof = await localExecutionPrincipal(owner);
      const invocation = {
        kind: 'background' as const,
        principal: {
          ...proof.localOwnerAuthentication,
          scope: { tenantId: owner.tenantId, userId: owner.userId }
        }
      };
      const current = todoService.forInvocation(invocation);
      await deliverTodoReminders({
        list: (cursor) => current.list(owner.ownerId, cursor),
        deliver: (todo, sourceKey) =>
          database.withCommitGuard(
            [
              {
                sql: 'SELECT id FROM personal_todos WHERE owner_id=? AND id=? AND revision=? AND deleted=0 AND completed=0',
                params: [owner.ownerId, todo.id, todo.revision],
                expectRows: 1
              }
            ],
            async () => {
              await current.get(owner.ownerId, todo.id);
              await notificationProducer.create({
                sourceKey,
                tenantId: owner.tenantId,
                userId: owner.userId,
                title: todo.title.slice(0, 160),
                body: todo.details?.description.slice(0, 2000) ?? '',
                level: 'info',
                actionLabel: '查看待办',
                actionRoute: '/?homeView=todos&todoId=' + todo.id
              });
            }
          )
      });
    },
    (error) => app.log.warn({ err: error }, 'todo reminder delivery failed')
  );
  app.addHook('onClose', stopTodoReminders);
  const companionNotifications = CompanionNotifications.sqlite(database, {
    notifications: notificationProducer,
    ...(options.hostKey?.syncCompanionNotifications
      ? {
          system: {
            actor: async () => {
              const actor = await resolveActor();
              return actor?.ownerId ? { ...actor, ownerId: actor.ownerId } : null;
            },
            available: () =>
              options.hostKey!.companionNotificationsAvailable?.() ?? Promise.resolve(false),
            sync: (batch: import('@keeco/contracts').CompanionNotificationBatch) =>
              options.hostKey!.syncCompanionNotifications!(batch)
          }
        }
      : {}),
    readable: (actor, sessionId) => companion.read(actor, sessionId),
    onError: (error) => app.log.warn({ err: error }, 'companion notification delivery failed')
  });
  let companionModels: import('@keeco/h2h').CompanionRuntimePorts['model'] | undefined;
  registerCompanionSettingsRoutes(app, {
    service: new CompanionSettingsService(
      companionStore,
      manualCompanionRuntime({
        inAppNotifications: true,
        systemNotifications: () =>
          options.hostKey?.companionNotificationsAvailable?.() ?? Promise.resolve(false),
        notificationFailure: async (accountId) => {
          const actor = await resolveActor();
          if (actor?.ownerId !== accountId) return false;
          const result = await database.query(
            `SELECT d.status FROM notification_system_delivery d
          JOIN app_notifications n ON n.id=d.notification_id WHERE n.tenant_id=? AND n.user_id=?
          ORDER BY d.attempted_at DESC,n.id DESC LIMIT 1`,
            [actor.tenantId, actor.userId]
          );
          return result.rows[0]?.status === 'failed';
        },
        available: async () => Boolean(companionModels && localTools),
        model: (account, selection) =>
          companionModels?.(account, selection) ?? Promise.resolve(null)
      })
    ),
    subjectId: (request) => request.localActor?.ownerId
  });
  registerHighlightsRoutes(app, {
    service: await SqliteHighlights.open(database, projects, sessions.store),
    discovery: null,
    resolveActor: (request) => request.localActor ?? null
  });
  if (options.hostKey) {
    const catalogFiber = runtime.context.plugin(
      createNativeAgentCatalogPlugin({
        ...(options.nativeAgentLibrary ? { library: options.nativeAgentLibrary } : {}),
        db: database,
        projects,
        sessions: sessions.store,
        workspaceId: config.runtime.workspaceId,
        ...(config.personal?.externalAgents ? { nativeAcp: config.personal.externalAgents } : {}),
        ownedTurns: async (provider, sessionId, ref) =>
          (await externalStore?.forProvider(provider).ownedTurns?.(sessionId, ref)) ?? [],
        projectHistory: async (actor, sessionId, history) => {
          if (!externalStore) return false;
          const source = (
            await runtime.context.nativeAgentCatalog.links.sources(actor, 'session', [sessionId])
          )[sessionId];
          if (!source) return false;
          for (const value of history.activities ?? []) {
            const saved = await externalStore
              .forProvider(source.provider)
              .saveActivity(sessionId, null, value);
            if (!saved.externalCallId) await projectExternalActivity(sessions.store, actor, saved);
          }
          return true;
        }
      })
    );
    await catalogFiber;
    app.addHook('onClose', async () => {
      await catalogFiber.dispose();
    });
  }
  const nativeLibrary = runtime.context.nativeAgentCatalog?.library;
  const nativeCatalogLinks = runtime.context.nativeAgentCatalog?.links;
  if (options.hostKey?.chooseProjectDirectory) {
    const folderFiber = runtime.context.plugin(
      createLocalProjectFoldersPlugin({
        projects,
        dataRoot: layout.root,
        pick: () => options.hostKey!.chooseProjectDirectory!()
      })
    );
    await folderFiber;
    app.addHook('onClose', async () => {
      await folderFiber.dispose();
    });
  }
  const localFolders = runtime.context.localProjectFolders;
  if (options.hostKey?.userTerminalsAvailable) {
    const terminalFiber = runtime.context.plugin(
      createUserTerminalPlugin({
        db: database,
        ...(options.userTerminalHome ? { homeDirectory: options.userTerminalHome } : {}),
        available: () => options.hostKey!.userTerminalsAvailable!(),
        authorize: async (actor, target) => {
          const check = async () => {
            const current = await resolveActor();
            if (!current || current.ownerId !== actor.ownerId)
              throw new Error('terminal_account_denied');
            if (target.sessionId) {
              const session = await sessions.store.getSession(actor, target.sessionId);
              if (!session || session.ownerId !== actor.userId || session.lifecycle !== 'open')
                throw new UserTerminalError(
                  'terminal_session_denied',
                  '当前会话不可访问或已归档，无法打开终端。',
                  403
                );
            }
            if (target.projectId) {
              const project = await projects.get(actor, target.projectId);
              if (project.lifecycle !== 'active')
                throw new UserTerminalError(
                  'terminal_project_archived',
                  '请先恢复项目，再打开终端。',
                  403
                );
            }
          };
          await check();
          // Imported/unbound projects are still valid contexts for a personal shell.
          // Only an explicit host folder binding grants a project startup directory.
          const bound =
            target.projectId && (await projects.get(actor, target.projectId)).localFolder;
          let folder: Awaited<ReturnType<NonNullable<typeof localFolders>['access']>> | undefined;
          if (bound) {
            try {
              folder = await localFolders?.access(actor, target.projectId!);
            } catch {
              throw new UserTerminalError(
                'terminal_directory_unavailable',
                '项目关联的本地文件夹不可访问，请在项目中检查文件夹关联。',
                403
              );
            }
            if (!folder)
              throw new UserTerminalError(
                'terminal_directory_unavailable',
                '当前宿主无法访问项目文件夹。',
                503
              );
          }
          return {
            ...target,
            directory: folder?.path ?? options.userTerminalHome ?? terminalHomeDirectory(),
            validate: async () => {
              await check();
              await folder?.validate();
            }
          };
        }
      })
    );
    await terminalFiber;
    app.addHook('onClose', async () => {
      await terminalFiber.dispose();
    });
  }
  registerUserTerminalRoutes(app, () => runtime.context.userTerminals);
  if (localFolders && credentialStore) {
    const pushFiber = runtime.context.plugin(
      createLocalRepositoryPushesPlugin({
        db: database,
        projects,
        folders: localFolders,
        ...(options.repositoryPushTransport ? { transport: options.repositoryPushTransport } : {})
      })
    );
    await pushFiber;
    app.addHook('onClose', async () => {
      await pushFiber.dispose();
    });
    const cloneFiber = runtime.context.plugin(
      createLocalRepositoryClonesPlugin({
        db: database,
        projects,
        folders: localFolders,
        ...(options.repositoryCloneRunner ? { runner: options.repositoryCloneRunner } : {})
      })
    );
    await cloneFiber;
    app.addHook('onClose', async () => {
      await cloneFiber.dispose();
    });
    registerRepositoryCloneRoutes(app, connections, runtime.context.localRepositoryClones);
  }

  let localTools: NativeAgentTools | undefined;
  let companionGoalMigration: LocalCompanionGoalMigration | null = null;
  let localSessionCapabilities:
    Awaited<ReturnType<typeof openLocalSessionCapabilities>> | undefined;
  let sessionDocuments: Awaited<ReturnType<typeof mountLocalBuiltinTools>>['documents'] | undefined;
  const sessionAttachmentOwner = new DocumentHostAttachments(
    artifacts,
    meta,
    'retire-on-interruption'
  );
  const requireFileOwner = async (actor: { tenantId: string; userId: string }) => {
    const owner = await owners.current();
    if (!owner || owner.tenantId !== actor.tenantId || owner.userId !== actor.userId)
      throw new Error('file_input_owner_required');
  };
  const fileInput = <T>(
    actor: { tenantId: string; userId: string },
    action: () => Promise<T>,
    validate: () => Promise<void> = () => requireFileOwner(actor)
  ) => {
    if (!localFileInput) throw new Error('files_input_authority_unavailable');
    return localFileInput(actor, validate, action);
  };
  const personalArtifactRead = createPersonalFileReadBoundary(
    artifacts,
    meta,
    (actor, validate, action) => fileInput(actor, action, validate)
  );
  const readPersonalArtifact = <T>(
    actor: { tenantId: string; userId: string },
    id: string,
    action: () => Promise<T>
  ) =>
    whiteboardMaterial.read(actor, id, () =>
      meetingAudio.read(actor, id, () => personalArtifactRead(actor, id, action))
    );
  const validateMeetingModelContext = async (run: import('@keeco/agent-runtime').RunRecord) => {
    if (!run.input.sessionContext) return;
    const actor = await actorResolution.resolve();
    if (
      !actor?.ownerId ||
      actor.userId !== run.input.principal?.subject.id ||
      actor.tenantId !== run.tenantId
    )
      throw new Error('meeting_model_owner_changed');
    await runtime.context.meeting.validateContext(
      { ...actor, ownerId: actor.ownerId },
      run.input.sessionContext
    );
  };
  let sessionApplicationGuard:
    import('./session-application-policy.js').SessionApplicationGuard | undefined;
  const guardSessionModelInputs = async <T>(
    run: import('@keeco/agent-runtime').RunRecord,
    task: () => Promise<T>
  ): Promise<T> => {
    if (!run.input.sessionContext) return database.withReadConsumerGuard(task);
    const principal = run.input.principal;
    if (!principal || principal.subject.kind !== 'user' || !sessionApplicationGuard)
      throw new Error('session_application_authority_required');
    const guard = sessionApplicationGuard;
    return database.withReadConsumerGuard(() =>
      guard.withPermissions(
        { tenantId: run.tenantId, userId: principal.subject.id },
        ['sessions.read', 'sessions.send'],
        task
      )
    );
  };
  const fileMetadataMany = localFileMetadataBatch({
    db: database,
    input: (actor, validate, action) => fileInput(actor, action, validate),
    attachments: (actor, ids, action) =>
      whiteboardMaterial.readMany(actor, ids, () => meetingAudio.readMany(actor, ids, action)),
    metadata: sessionAttachmentOwner.metadata.bind(sessionAttachmentOwner)
  });
  const validateFileModelInputs = createLocalFileModelInputValidator({
    metadataMany: fileMetadataMany,
    session: guardSessionModelInputs,
    store: () => runtime.context.personalLocalRuns?.store,
    legacyToolSources: async (run, transcript, signal) => {
      if (!localData) throw new Error('data_application_authority_required');
      await localData.validateLegacyModelSources(run, transcript, signal);
    },
    owner: requireFileOwner,
    getInput: (run, id) =>
      sessions.admission.getInput(
        { tenantId: run.tenantId },
        run.input.sessionContext!.sessionId,
        id
      ),
    input: (actor, validate, action) => fileInput(actor, action, validate),
    document: documentAccess,
    meeting: validateMeetingModelContext,
    attachments: (actor, ids, action) =>
      whiteboardMaterial.readMany(actor, ids, () => meetingAudio.readMany(actor, ids, action)),
    metadata: (actor, id) => sessionAttachments.metadata(actor, id),
    materialOrder: async (run) => {
      if (
        !peerDelegation &&
        (run.input.materialProvenance ||
          run.input.materialParts?.length ||
          run.idempotencyKey.startsWith('peer:'))
      )
        throw new Error('peer_task_binding_missing');
      return (await peerDelegation?.materialOrder(run)) ?? null;
    }
  });

  const sessionAttachments = {
    publish: sessionAttachmentOwner.publish.bind(sessionAttachmentOwner),
    read: (actor: Parameters<DocumentHostAttachments['read']>[0], id: string) =>
      whiteboardMaterial.read(actor, id, () =>
        meetingAudio.read(actor, id, () =>
          fileInput(actor, () => sessionAttachmentOwner.read(actor, id))
        )
      ),
    find: (actor: Parameters<DocumentHostAttachments['read']>[0], id: string) =>
      whiteboardMaterial.read(actor, id, () =>
        meetingAudio.read(actor, id, () =>
          fileInput(actor, () => sessionAttachmentOwner.find(actor, id))
        )
      ),
    metadata: (actor: Parameters<DocumentHostAttachments['metadata']>[0], id: string) =>
      whiteboardMaterial.read(actor, id, () =>
        meetingAudio.read(actor, id, () =>
          fileInput(actor, () => sessionAttachmentOwner.metadata(actor, id))
        )
      ),
    openReader: async (
      actor: Parameters<DocumentHostAttachments['openReader']>[0],
      id: string,
      context?: Parameters<DocumentHostAttachments['openReader']>[2]
    ) => {
      let opened: Awaited<ReturnType<DocumentHostAttachments['openReader']>> | undefined;
      try {
        return await whiteboardMaterial.read(actor, id, () =>
          meetingAudio.read(actor, id, () =>
            fileInput(actor, async () => {
              opened = await sessionAttachmentOwner.openReader(actor, id, context);
              const original = opened;
              return {
                ...original,
                reader: {
                  close: () => original.reader.close(),
                  next: async () => {
                    try {
                      return await whiteboardMaterial.read(actor, id, () =>
                        meetingAudio.read(actor, id, () =>
                          fileInput(actor, () => original.reader.next())
                        )
                      );
                    } catch (error) {
                      await original.reader.close();
                      throw error;
                    }
                  }
                }
              };
            })
          )
        );
      } catch (error) {
        await opened?.reader.close();
        throw error;
      }
    }
  };
  const whiteboardApplication = localWhiteboardAuthority({
    appStore: runtime.context.appStore,
    owner: () => owners.current(),
    fence: async () => {
      await database.query('SELECT 1');
    },
    policy: async (ownerId, capability, action) => {
      const actor = await resolveActor();
      if (!localPermissions || !actor || actor.ownerId !== ownerId)
        throw Object.assign(new Error('白板权限服务暂不可用。'), { statusCode: 503 });
      return localPermissions.withApplicationPolicy(actor.userId, capability, action);
    }
  });
  await runtime.composition.mount({
    name: '@keeco/plugins/builtin/whiteboard',
    plugin: createWhiteboardPlugin(await createSqliteWhiteboardStore(database), {
      application: (actor, permission, action) =>
        database.withReadConsumerGuard(() => whiteboardApplication(actor, permission, action)),
      session: async (actor, write, action) => {
        const owner = await owners.current();
        if (!owner || owner.ownerId !== actor.ownerId || !actor.sessionId)
          throw new Error('whiteboard_session_required');
        return database.withCommitGuard(
          meetingSessionGuards(owner, actor.sessionId, write),
          async () => {
            await database.query('SELECT 1');
            const result = await action();
            await database.query('SELECT 1');
            return result;
          }
        );
      },
      snapshot: async (actor, board, action) => {
        const owner = await owners.current();
        if (!owner || owner.ownerId !== actor.ownerId) throw new Error('whiteboard_owner_changed');
        const guards: import('@keeco/storage').SqliteStatement[] = [
          {
            sql: 'SELECT 1 FROM whiteboards WHERE id=? AND owner_id=? AND version=?',
            params: [board.id, actor.ownerId, board.version],
            expectRows: 1
          }
        ];
        if (actor.source === 'agent') {
          if (!actor.sessionId || !actor.scopeId) throw new Error('whiteboard_scope_required');
          guards.push(...meetingSessionGuards(owner, actor.sessionId, false), {
            sql: "SELECT 1 FROM whiteboards b,json_each(b.body,'$.scopes') s WHERE b.id=? AND json_extract(s.value,'$.id')=? AND json_extract(s.value,'$.sessionId')=? AND json_extract(s.value,'$.expiresAt')>strftime('%Y-%m-%dT%H:%M:%fZ','now')",
            params: [board.id, actor.scopeId, actor.sessionId],
            expectRows: 1
          });
        }
        return database.withCommitGuard(guards, async () => {
          const value = await action();
          await database.query('SELECT 1');
          return value;
        });
      }
    })
  });
  const whiteboardOwner = (await owners.current())!;
  const whiteboardMapping = await findNativeWhiteboardApplication(
    runtime.context.appStore.catalog,
    { kind: 'local-owner', id: whiteboardOwner.ownerId }
  );
  if (!whiteboardMapping) throw new Error('whiteboard_application_mapping_required');
  const whiteboardService = runtime.context.whiteboard;
  const whiteboardIncarnation = newEntityId();
  if (options.hostProfile !== 'mobile')
    runtime.context.appStore.attachWhiteboardHost({
      owner: { kind: 'local-owner', id: whiteboardOwner.ownerId },
      target: { kind: 'local-device', host: 'desktop', hostId: whiteboardOwner.deviceId },
      async probe() {
        const current = await owners.current();
        const entry = runtime.composition.snapshot().find((row) => row.id === 'keeco-whiteboard');
        if (
          !localPermissions ||
          !current ||
          current.ownerId !== whiteboardOwner.ownerId ||
          current.deviceId !== whiteboardOwner.deviceId ||
          runtime.context.whiteboard !== whiteboardService ||
          !whiteboardService.lifecycle.active ||
          !entry?.active ||
          entry.name !== '@keeco/plugins/builtin/whiteboard' ||
          runtime.composition.healthIssues(['keeco-whiteboard', 'personal-local-sessions']).length
        )
          throw new Error('app_store_host_unavailable');
        await database.query('SELECT id FROM whiteboards LIMIT 0');
        return {
          entryId: entry.id,
          name: entry.name,
          version: '0.1.0',
          abi: 'keeco-whiteboard-local-v1',
          incarnation: whiteboardIncarnation
        };
      }
    });
  const whiteboardMaterial = localWhiteboardMaterial({
    db: database,
    artifacts,
    meta,
    owner: () => owners.current(),
    service: () => runtime.context.whiteboard,
    application: whiteboardApplication
  });
  mountWhiteboards(
    app,
    () => runtime.context.whiteboard,
    (request) => request.localActor?.ownerId,
    async (request, sessionId) => {
      const actor = request.localActor!;
      const scope = { tenantId: actor.tenantId };
      const store = runtime.context.personalLocalSessions.store;
      const session = await store.getSession(scope, sessionId);
      const role = effectiveRole(
        await store.listMemberships(scope, sessionId),
        'human',
        actor.userId
      );
      if (!session || session.lifecycle !== 'open' || !role || !['owner', 'editor'].includes(role))
        throw Object.assign(new Error('当前会话不可编辑。'), { statusCode: 403 });
    },
    async (request, id, input) => {
      const actor = request.localActor!,
        principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
      if (!localFileAdmission || principal?.kind !== 'local-owner')
        throw new Error('whiteboard_file_import_required');
      return localFileAdmission({ kind: 'human', principal }, actor, 'files.import', {}, () =>
        whiteboardMaterial.publish(actor, id, input)
      );
    }
  );
  const meetingSkillService = runtime.context.personalLocalRuns
    ? await createLocalSkillService(database, artifacts, externalSkillPackages)
    : undefined;
  const generateMeetingText = async (
    actor: import('@keeco/plugins/builtin/meeting').MeetingActor,
    modelIdentifier: string,
    prompt: string,
    auditRequestId: string,
    signal: AbortSignal,
    revalidate: () => Promise<void>
  ) => {
    if (isConnectedModel(modelIdentifier))
      return (
        (await connectedModels.completeText(actor, modelIdentifier, {
          instruction: '',
          prompt,
          signal,
          beforeDispatch: revalidate
        })) ?? ''
      );
    const catalog = catalogServices.get()?.catalog;
    if (!catalog || !secrets) throw new Error('Meeting model unavailable');
    const call = createGovernedAdHocModelCall({
      goalBudget: createGoalModelBudgetResolver({
        runs: {
          getRun: async (id) => runtime.context.personalLocalRuns?.store.getRun(id) ?? null
        },
        admission: runtime.context.personalLocalSessions.admission,
        goals: runtime.context.personalLocalSessions.store
      }),
      ...(await localModelGovernance(database)),

      store: catalog,
      policy: new PersonalLocalModelAccessPolicy(catalog, async (principal) => [principal]),
      credentials: new ProviderCredentialResolver(await secrets.box()),
      ...(delegationBilling.billing ? { wrap: delegationBilling.billing.wrap } : {})
    });
    const result = await call({
      ...actor,
      modelIdentifier,
      generate: {
        transcript: [{ role: 'user', content: prompt }],
        tools: [],
        stream: false,
        signal,
        auditRequestId,
        beforeDispatch: revalidate
      }
    });
    return result;
  };
  const meetingApplication = localMeetingAuthority({
    appStore: runtime.context.appStore,
    owner: () => owners.current(),
    fence: async () => {
      await database.query('SELECT 1');
    },
    policy: async (ownerId, capability, action) => {
      const actor = await resolveActor();
      if (!localPermissions || !actor || actor.ownerId !== ownerId)
        throw Object.assign(new Error('会议权限服务暂不可用。'), { statusCode: 503 });
      return localPermissions.withApplicationPolicy(actor.userId, capability, action);
    }
  });
  await runtime.composition.mount({
    name: '@keeco/plugins/builtin/meeting',
    projection: meetingProjection,
    plugin: createMeetingPlugin({
      application: meetingApplication,
      commitGuard: (actor, sessionId, write, action, selection) =>
        database.withCommitGuard(
          [
            ...meetingSessionGuards(actor, sessionId, write),
            ...(selection
              ? [
                  {
                    sql: "SELECT session_id FROM session_meetings WHERE session_id=? AND owner_id=? AND json_extract(body,'$.id')=? AND json_extract(body,'$.revision')=?",
                    params: [sessionId, actor.ownerId!, selection.meetingId, selection.revision],
                    expectRows: 1
                  }
                ]
              : [])
          ],
          action
        ),
      ...(meetingSkillService ? { skills: meetingSkillService } : {}),
      store: await createSqliteMeetingStore(database),
      sessions: runtime.context.personalLocalSessions.store,
      sessionProjects: (actor, ids) => projects.sessionProjects(actor, ids),
      verifyAudio: (actor, id) => sessionAttachments.metadata(actor, id),
      tasks: createMeetingTaskPort({
        service: () => sessionService,
        ledger: () => messageLedger,
        admission: runtime.context.personalLocalSessions.admission,
        runs: () => runtime.context.personalLocalRuns?.store,
        workspaceId: config.runtime.workspaceId,
        ceiling: async (actor) => {
          if (!actor.ownerId) throw new Error('local_owner_required');
          const result = await authorityCeilingSource.ceiling({
            subject: { kind: 'local-owner', ownerId: actor.ownerId },
            workspaceId: config.runtime.workspaceId
          });
          if (!result.ok) throw Object.assign(new Error(result.message), { statusCode: 403 });
          return { ...result.facts };
        }
      })
    })
  });
  const meetingOwner = (await owners.current())!;
  const meetingMapping = await findNativeMeetingApplication(runtime.context.appStore.catalog, {
    kind: 'local-owner',
    id: meetingOwner.ownerId
  });
  if (!meetingMapping) throw new Error('meeting_application_mapping_required');
  const meetingService = runtime.context.meeting;
  const meetingIncarnation = newEntityId();
  runtime.context.appStore.attachMeetingHost({
    owner: { kind: 'local-owner', id: meetingOwner.ownerId },
    target: {
      kind: 'local-device',
      host: options.hostProfile === 'mobile' ? 'mobile' : 'desktop',
      hostId: meetingOwner.deviceId
    },
    async probe() {
      const current = await owners.current(),
        entry = runtime.composition.snapshot().find((row) => row.id === 'keeco-meeting');
      if (
        !localPermissions ||
        !current ||
        current.ownerId !== meetingOwner.ownerId ||
        current.deviceId !== meetingOwner.deviceId ||
        runtime.context.meeting !== meetingService ||
        !meetingService.available ||
        !entry?.active ||
        entry.name !== '@keeco/plugins/builtin/meeting' ||
        runtime.composition.healthIssues(['keeco-meeting', 'personal-local-sessions']).length
      )
        throw new Error('app_store_host_unavailable');
      await database.query('SELECT session_id FROM session_meetings LIMIT 0');
      return {
        entryId: entry.id,
        name: entry.name,
        version: '0.1.0',
        abi: 'keeco-meeting-local-v1',
        incarnation: meetingIncarnation
      };
    }
  });
  const sessionsOwner = (await owners.current())!;
  const sessionsMapping = await findNativeSessionsApplication(runtime.context.appStore.catalog, {
    kind: 'local-owner',
    id: sessionsOwner.ownerId
  });
  if (!sessionsMapping) throw new Error('sessions_application_mapping_required');
  if (!runtime.context.personalLocalRuns || !meetingSkillService) {
    const ownerApplicationSettings =
      await SqliteCapabilityPermissionStorage.openOwnerSettings(database);
    const sessionPolicyBinding = {
      ownerId: sessionsOwner.ownerId,
      itemId: sessionsMapping.item.id
    };
    sessionApplicationGuard = sessionApplicationGuardOf({
      withApplicationPolicy: (source, capability, task) =>
        ownerApplicationSettings.withApplicationPolicy(
          source,
          sessionPolicyBinding,
          capability,
          task
        )
    });
  }
  const sessionsService = runtime.context.personalLocalSessions;
  const sessionsIncarnation = newEntityId();
  if (options.hostProfile !== 'mobile')
    runtime.context.appStore.attachSessionsHost({
      owner: { kind: 'local-owner', id: sessionsOwner.ownerId },
      target: { kind: 'local-device', host: 'desktop', hostId: sessionsOwner.deviceId },
      async probe() {
        const current = await owners.current(),
          entry = runtime.composition
            .snapshot()
            .find((row) => row.id === 'personal-local-sessions');
        if (
          !sessionApplicationGuard ||
          !current ||
          current.ownerId !== sessionsOwner.ownerId ||
          current.deviceId !== sessionsOwner.deviceId ||
          runtime.context.personalLocalSessions !== sessionsService ||
          !entry?.active ||
          entry.name !== '@keeco/personal-local-sessions' ||
          runtime.composition.healthIssues(['personal-local-sessions']).length
        )
          throw new Error('app_store_host_unavailable');
        await database.query('SELECT id FROM sessions LIMIT 0');
        return {
          entryId: entry.id,
          name: entry.name,
          version: '0.1.0',
          abi: 'keeco-sessions-local-v1',
          incarnation: sessionsIncarnation
        };
      }
    });
  if (credentialStore)
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/connections/feishu',
      plugin: createFeishuConnectionPlugin({
        ...(options.feishuConnectionApi ? { api: options.feishuConnectionApi } : {}),
        localOrigin: config.identity.localOrigin!,
        actor: async () => {
          const actor = await resolveActor();
          return actor?.ownerId ? { ...actor, ownerId: actor.ownerId } : null;
        }
      })
    });
  // 历史连接服务保留其适配器；原生日历调用只使用共享出站网关。
  if (credentialStore)
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/connectors/feishu/provider',
      plugin: createFeishuProviderManifestPlugin()
    });
  if (credentialStore && appStoreCredentialAuthority && options.hostProfile !== 'mobile') {
    const owner = await owners.current();
    if (!owner) throw new Error('local_owner_required');
    const store = runtime.context.appStore;
    const containers = runtime.context.appStoreExternalContainers;
    const authority = appStoreCredentialAuthority;
    const mounted = runtime.context.connections;
    const provider = mounted.registry.providerOf('feishu');
    const calendar = mounted.registry.connectorOf('feishu-calendar');
    const applicationCalendar = mounted.registry.connectorOf('feishu-application-calendar');
    const applicationWriter = mounted.registry.connectorOf('feishu-application-calendar-write');
    const incarnation = newEntityId();
    let active = true;
    const sourceListeners = new Set<() => void>();
    runtime.context.effect(() => () => {
      active = false;
      for (const listener of sourceListeners) listener();
      sourceListeners.clear();
    });
    const feishuHost = store.attachFeishuHost({
      owner: { kind: 'local-owner', id: owner.ownerId },
      target: { kind: 'local-device', host: 'desktop', hostId: owner.deviceId },
      async probe() {
        const current = await owners.current();
        const entry = runtime.composition
          .snapshot()
          .find((row) => row.name === '@keeco/plugins/builtin/connectors/feishu/provider');
        if (
          !active ||
          !current ||
          current.ownerId !== owner.ownerId ||
          current.deviceId !== owner.deviceId ||
          runtime.context.appStore !== store ||
          runtime.context.appStoreExternalContainers !== containers ||
          runtime.context.connections !== mounted ||
          !mounted.available ||
          !mounted.invocation ||
          !entry?.active ||
          !provider ||
          !calendar ||
          !applicationCalendar ||
          !applicationWriter ||
          mounted.registry.providerOf('feishu') !== provider ||
          mounted.registry.connectorOf('feishu-calendar') !== calendar ||
          mounted.registry.connectorOf('feishu-application-calendar') !== applicationCalendar ||
          mounted.registry.connectorOf('feishu-application-calendar-write') !== applicationWriter ||
          !mounted.invocation.operationOf('feishu-calendar', 'list-calendars') ||
          !mounted.invocation.operationOf('feishu-calendar', 'read-events') ||
          mounted.invocation.operationOf('feishu-application-calendar', 'list-calendars')
            ?.version !== '1.0.0' ||
          mounted.invocation.operationOf('feishu-application-calendar', 'read-events')?.version !==
            '1.0.0' ||
          mounted.invocation.operationOf('feishu-application-calendar-write', 'update-event')
            ?.version !== '1.0.0' ||
          mounted.invocation.operationOf('feishu-application-calendar-write', 'delete-event')
            ?.version !== '1.0.0'
        )
          throw new Error('app_store_host_unavailable');
        return { incarnation, version: calendar.version, entryId: entry.id };
      },
      async credential(requested, itemId, secretRef, configurationKey = 'credential') {
        const reference = await authority.resolve(requested, {
          itemId,
          configurationKey,
          secretRef
        });
        if (reference.externalIdentity?.providerId !== 'feishu')
          throw new Error('app_store_forbidden');
        const account = await connectionCoreStore.externalAccountOf(
          reference.externalIdentity.externalAccountId
        );
        if (
          !account?.tenantKey ||
          account.providerAppId !== reference.externalIdentity.providerAppId
        )
          throw new Error('app_store_forbidden');
        return { ...reference.externalIdentity, tenantKey: account.tenantKey };
      },
      async prepare(operation, scope, commit) {
        const plan =
          operation.planId &&
          (await store.installations.getPlan(operation.owner, operation.planId));
        const credential =
          plan && plan.graph.find((row) => row.itemId === plan.itemId)?.settings.credential;
        if (!plan || !credential || typeof credential !== 'object' || !('secretRef' in credential))
          throw new Error('app_store_configuration_invalid');
        // Container preparation holds the original lease guard. Receipt completion
        // performs its own atomic lease/control CAS; the credential guard spans both.
        await authority.consume(
          operation.owner,
          { itemId: plan.itemId, configurationKey: 'credential', secretRef: credential.secretRef },
          async () => {
            const prepare = async () => {
              await containers.prepareCalendars(operation, scope);
              await commit();
            };
            const additional = plan.graph.find((row) => row.itemId === plan.itemId)?.settings
              .applicationCredential;
            const current = await store.installations.get(
              operation.owner,
              operation.installationId
            );
            const retained = current?.effectiveRevisionId
              ? await store.installations.getRevision(operation.owner, current.effectiveRevisionId)
              : null;
            const retainedPlan = retained
              ? await store.installations.getPlan(operation.owner, retained.planId)
              : null;
            const retainedBinding = retainsFeishuConfiguration(operation, plan, retainedPlan);
            if (additional !== undefined && !retainedBinding) {
              if (!additional || typeof additional !== 'object' || !('secretRef' in additional))
                throw new Error('app_store_configuration_invalid');
              await authority.consume(
                operation.owner,
                {
                  itemId: plan.itemId,
                  configurationKey: 'applicationCredential',
                  secretRef: additional.secretRef
                },
                prepare
              );
            } else await prepare();
          }
        );
      },
      async cleanup(operation, scope, commit) {
        await authority.consumeOwner(operation.owner, scope.target.hostId, async () => {
          await containers.cleanup(operation, scope);
          await commit();
        });
      }
    });
    registerInstalledFeishuCalendarRoutes(app, {
      platform: installedFeishuPlatform({
        host: feishuHost,
        installations: store.installations,
        references: authority,
        core: connectionCoreStore,
        credentials: credentialStore,
        registry: mounted.registry,
        egress: runtime.context.egress,
        authorization: runtime.context.authorization,
        current: () =>
          active && runtime.context.connections === mounted && runtime.context.appStore === store
      }),
      authorization: installedFeishuCalendarAuthorization({
        host: feishuHost,
        credentials: authority,
        catalog: store.catalog,
        invocation: () =>
          active && runtime.context.connections === mounted ? mounted.invocation : null
      }),
      principalOf: (request) =>
        (request as { keecoPrincipal?: Principal | null }).keecoPrincipal ?? null,
      read: installedFeishuCalendarReads({
        host: feishuHost,
        installations: store.installations,
        credentials: authority,
        invocation: () =>
          active && runtime.context.connections === mounted ? mounted.invocation : null,
        authorize: (principal, task) =>
          authority.consumeOwner(
            { kind: 'local-owner', id: principal.ownerId },
            principal.deviceId,
            async () => {
              if (
                !active ||
                principal.ownerId !== owner.ownerId ||
                principal.deviceId !== owner.deviceId ||
                principal.scope.tenantId !== owner.tenantId ||
                principal.scope.userId !== owner.userId ||
                !localPermissions
              )
                throw new AppStoreError('app_store_forbidden');
              const decision = await runtime.context.authorization.authorize({
                principal,
                action: 'application.invoke',
                resource: { type: 'agenda', id: owner.ownerId, scope: principal.scope },
                context: { operation: 'external-calendar.read' }
              });
              if (decision.effect !== 'allow') throw new AppStoreError('app_store_forbidden');
              return localPermissions.withApplicationPolicy(
                owner.userId,
                'agenda.events.read',
                task
              );
            }
          )
      })
    });
    const source = await store.catalog.findSource(
      { kind: 'local-owner', id: owner.ownerId },
      'keeco.native-descriptions',
      'feishu',
      FEISHU_APP_REVISION
    );
    if (!source) throw new Error('app_store_source_drift');
    installedApplicationSources.push({
      itemId: source.item.id,
      capabilities: ['agenda.events.read', 'agenda.events.update', 'agenda.events.delete'],
      async resolve(requested, installationId, revisionId) {
        const facts = await feishuHost.resolve(requested, installationId, revisionId);
        const root = facts.plan.graph.find((node) => node.itemId === facts.installation.itemId);
        const credential = root?.settings.credential;
        if (!root || !credential || typeof credential !== 'object' || !('secretRef' in credential))
          throw new Error('app_store_configuration_invalid');
        const version = await store.catalog.getVersion(requested, root.itemId, root.versionId);
        if (!version) throw new Error('app_store_source_drift');
        return {
          capabilities: feishuAgendaCapabilities(version.manifest),
          pin: {
            installationId,
            itemId: root.itemId,
            revisionId: facts.revision.id,
            versionId: root.versionId,
            artifactDigest: root.artifactDigest
          },
          scope: facts.scope,
          consume: (task) =>
            authority.consume(
              requested,
              {
                itemId: root.itemId,
                configurationKey: 'credential',
                secretRef: credential.secretRef
              },
              () =>
                database.withLifecycleCommitGuard(
                  {
                    get active() {
                      return (
                        active &&
                        runtime.context.appStore === store &&
                        store.feishuHost === feishuHost
                      );
                    },
                    onDispose(callback) {
                      sourceListeners.add(callback);
                      return () => {
                        sourceListeners.delete(callback);
                      };
                    }
                  },
                  task
                )
            )
        };
      },
      async selected(source) {
        return (
          (
            await containers.calendarSources({
              owner: source.scope.owner,
              installationId: source.pin.installationId,
              revisionId: source.pin.revisionId,
              scope: source.scope
            })
          ).length > 0
        );
      }
    });
  }
  if (credentialStore)
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/connections/tencent-meeting',
      plugin: createTencentMeetingProviderPlugin({
        root: join(layout.root, 'integrations', 'tencent-meeting-cli'),
        ...(options.agendaTencentCliDriver ? { driver: options.agendaTencentCliDriver } : {}),
        actor: async () => {
          const actor = await resolveActor();
          return actor?.ownerId ? { ...actor, ownerId: actor.ownerId } : null;
        }
      })
    });
  if (
    options.hostKey?.systemCalendar &&
    appStoreCredentialAuthority &&
    options.hostProfile !== 'mobile'
  ) {
    const current = await owners.current();
    if (!current) throw new Error('local_owner_required');
    const owner = { kind: 'local-owner' as const, id: current.ownerId };
    const store = runtime.context.appStore;
    const port: import('@keeco/contracts').SystemCalendarPort = (request) =>
      options.hostKey!.systemCalendar!(request);
    const authority = appStoreCredentialAuthority;
    const incarnation = newEntityId();
    let active = true;
    const listeners = new Set<() => void>();
    runtime.context.effect(() => () => {
      active = false;
      for (const listener of listeners) listener();
      listeners.clear();
    });
    const consume = <T>(task: () => Promise<T>) =>
      authority.consumeOwner(owner, current.deviceId, () =>
        database.withLifecycleCommitGuard(
          {
            get active() {
              return active && runtime.context.appStore === store;
            },
            onDispose(callback) {
              listeners.add(callback);
              return () => {
                listeners.delete(callback);
              };
            }
          },
          task
        )
      );
    const calendarHost = store.attachOsHost({
      key: 'calendar',
      owner,
      target: { kind: 'local-device', host: 'desktop', hostId: current.deviceId },
      async probe() {
        return consume(async () => {
          if ((await port({ action: 'status' })).permission === 'unavailable')
            throw new Error('app_store_host_unavailable');
          return { incarnation, version: '1.0.0', entryId: 'keeco-system-calendar' };
        });
      },
      prepare: (_operation, _scope, commit) => consume(commit),
      cleanup: (_operation, _scope, commit) => consume(commit)
    });
    registerInstalledSystemCalendarRoutes(app, {
      principalOf: (request) =>
        (request as { keecoPrincipal?: Principal | null }).keecoPrincipal ?? null,
      invoke: installedSystemCalendar({
        host: calendarHost,
        installations: store.installations,
        port,
        authorize: (principal, request, task) =>
          consume(async () => {
            if (
              principal.kind !== 'local-owner' ||
              principal.ownerId !== current.ownerId ||
              principal.deviceId !== current.deviceId ||
              principal.scope.tenantId !== current.tenantId ||
              principal.scope.userId !== current.userId
            )
              throw new AppStoreError('app_store_forbidden');
            if (request.action === 'status') return task();
            const decision = await runtime.context.authorization.authorize({
              principal,
              action: 'application.invoke',
              resource: { type: 'agenda', id: current.ownerId, scope: principal.scope },
              context: { operation: `system-calendar.${request.action}` }
            });
            if (decision.effect !== 'allow' || !localPermissions)
              throw new AppStoreError('app_store_forbidden');
            return localPermissions.withApplicationPolicy(
              current.userId,
              'agenda.events.read',
              task
            );
          })
      })
    });
  }
  const agendaStore = await createSqliteAgendaStore(database);
  const installedAgenda =
    runtime.context.appStore.feishuHost && appStoreCredentialAuthority && connectorRuns
      ? await localFeishuAgenda({
          store: runtime.context.appStore,
          credentials: appStoreCredentialAuthority,
          containers: () => runtime.context.appStoreExternalContainers,
          runs: connectorRuns.store,
          invocation: () => runtime.context.connections.invocation,
          authorization: runtime.context.authorization,
          owner: () => owners.current(),
          policy: (userId, capability, task) => {
            if (!localPermissions) throw new AppStoreError('app_store_host_unavailable');
            return localPermissions.withApplicationPolicy(userId, capability, task);
          },
          coordinate: (key, task) => database.coordinate(key, task)
        })
      : undefined;
  const agendaAuthority = await localAgendaAuthority({
    ...(installedAgenda ? { withInstalledSource: installedAgenda.withInstalledSource } : {}),
    policy: async (ownerId, capability, task) => {
      if (!localPermissions)
        throw Object.assign(new Error('日程权限服务暂不可用。'), {
          statusCode: 503,
          agendaPublicMessage: '日程权限服务暂不可用。'
        });
      const actor = await resolveActor();
      if (!actor || actor.ownerId !== ownerId) throw new Error('agenda_owner_required');
      return localPermissions.withApplicationPolicy(actor.userId, capability, task);
    },
    database,
    store: agendaStore,
    appStore: runtime.context.appStore,
    authorization: runtime.context.authorization,
    owner: () => owners.current()
  });
  await runtime.composition.mount({
    name: '@keeco/plugins/builtin/meeting-agenda',
    plugin: createMeetingAgendaPlugin({
      ...agendaAuthority,
      ...(installedAgenda ? { externalCalendars: installedAgenda.externalCalendars } : {}),
      backgroundInvocation: async () => {
        const owner = await owners.current();
        if (!owner) throw new Error('local_owner_required');
        const ceiling = await authorityCeilingSource.ceiling({
          subject: { kind: 'local-owner', ownerId: owner.ownerId },
          workspaceId: config.runtime.workspaceId
        });
        if (!ceiling.ok || !ceiling.facts.localOwnerAuthentication)
          throw new Error('local_owner_required');
        return {
          kind: 'background',
          principal: {
            ...ceiling.facts.localOwnerAuthentication,
            scope: { tenantId: owner.tenantId, userId: owner.userId }
          }
        };
      },
      manualLocalOnly: true,
      ...(credentialStore
        ? {
            feishu: runtime.context.feishuConnection,
            tencentCli: runtime.context.tencentMeetingConnection.cli,
            tencentMeeting: runtime.context.tencentMeetingConnection.calendar
          }
        : {}),
      calendarAccount: async () => (await resolveActor())?.ownerId ?? null,
      ...(secrets
        ? {
            parseText: async (
              accountId: string,
              prompt: string,
              requestId: string,
              signal: AbortSignal,
              revalidate: () => Promise<void>
            ) => {
              const actor = await resolveActor();
              if (!actor || actor.ownerId !== accountId)
                throw Object.assign(new Error('当前设备无权解析此日程。'), { statusCode: 403 });
              const catalog = catalogServices.get()?.catalog;
              if (!catalog)
                throw Object.assign(new Error('请先配置默认会话模型。'), { statusCode: 503 });
              const credentials = new ProviderCredentialResolver(await secrets.box());
              const policy = new PersonalLocalModelAccessPolicy(catalog, async (principal) => [
                principal
              ]);
              const models = new ModelCatalogService(
                catalog,
                credentials,
                new ProviderProbe({ store: catalog, credentials }),
                policy
              );
              const selected = await connectedModels.defaultView(
                { ...actor, admin: false },
                models,
                catalog
              );
              if (!selected.available || !selected.effectiveModelId)
                throw Object.assign(new Error('请先在模型设置中配置可用的默认会话模型。'), {
                  statusCode: 409
                });
              const result = await generateMeetingText(
                { ...actor, ownerId: accountId },
                selected.effectiveModelId,
                prompt,
                requestId,
                signal,
                revalidate
              );
              return typeof result === 'string' ? result : (result.content ?? '');
            }
          }
        : {}),
      store: agendaStore,
      ...(options.hostKey?.syncAgendaReminders
        ? {
            reminders: {
              account: async () => (await resolveActor())?.ownerId ?? null,
              sync: (batch: import('@keeco/contracts').AgendaReminderBatch) =>
                options.hostKey!.syncAgendaReminders!(batch)
            }
          }
        : {}),
      meeting: createAgendaMeetingPort({
        ownerKind: 'local-owner',
        projects,
        sessions: runtime.context.personalLocalSessions.store,
        actor: resolveActor,
        workspaceId: config.runtime.workspaceId,
        ...(options.hostKey?.openMeetingUrl
          ? {
              openExternal: (url: string, meetingCode?: string) =>
                options.hostKey!.openMeetingUrl!(url, meetingCode)
            }
          : {})
      }),
      validateAccount: async (accountId) => {
        const current = await resolveActor();
        if (!current || current.ownerId !== accountId)
          throw Object.assign(new Error('当前设备无权访问此日程。'), { statusCode: 403 });
      }
    })
  });
  if (options.hostProfile !== 'mobile') {
    const agendaService = runtime.context.meetingAgenda;
    const currentOwner = await owners.ensure();
    runtime.context.appStore.attachAgendaHost({
      owner: { kind: 'local-owner', id: currentOwner.ownerId },
      target: { kind: 'local-device', host: 'desktop', hostId: currentOwner.deviceId },
      async probe() {
        const owner = await owners.current();
        const entry = runtime.composition
          .snapshot()
          .find((row) => row.id === 'keeco-meeting-agenda');
        if (
          !owner ||
          owner.ownerId !== currentOwner.ownerId ||
          owner.deviceId !== currentOwner.deviceId ||
          runtime.context.meetingAgenda !== agendaService ||
          !entry?.active ||
          entry.name !== '@keeco/plugins/builtin/meeting-agenda' ||
          runtime.composition.healthIssues(['keeco-meeting-agenda', 'personal-local-sessions'])
            .length
        )
          throw new Error('app_store_host_unavailable');
        await database.query('SELECT 1 FROM projects LIMIT 0');
        return { entryId: entry.id, name: entry.name, ...(await agendaService.probe()) };
      }
    });
  }
  mountTencentMeetingConnection(
    app,
    () => runtime.context.tencentMeetingConnection,
    (request) => request.localActor?.ownerId
  );
  mountFeishuConnection(
    app,
    () => runtime.context.feishuConnection,
    (request) => request.localActor?.ownerId
  );
  mountMeetingAgenda(
    app,
    () => runtime.context.meetingAgenda,
    (request) => request.localActor?.ownerId,
    (request) => {
      const principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
      return principal && principal.kind !== 'agent-run' ? { kind: 'human', principal } : null;
    }
  );
  const meetingAudio = localMeetingAudio({
    db: database,
    meta,
    artifacts,
    sessions: sessions.store,
    owner: () => owners.current(),
    application: meetingApplication
  });
  const meetings = mountSessionMeetings(
    app,
    () => runtime.context.meeting,
    (request) => {
      const actor = request.localActor;
      return actor?.ownerId ? { ...actor, ownerId: actor.ownerId } : null;
    }
  );
  let attachmentParsing:
    | Pick<
        Awaited<ReturnType<typeof mountLocalDocumentFiles>>,
        'extractAttachmentText' | 'understandAttachment'
      >
    | undefined;
  let externalSetup: DesktopExternalAgentSetup | undefined;
  let externalStore: Awaited<ReturnType<typeof openExternalAgentStore>> | undefined;
  let localFileAdmission: import('@keeco/plugins/builtin/files').FileAdmission | undefined;
  let localFolderRunLedger: LocalFolderRunLedger | undefined;
  let localPermissionStorage: SqliteCapabilityPermissionStorage | undefined;
  let projectApplicationGuard:
    import('@keeco/plugins/builtin/projects').ProjectApplicationGuard | undefined;
  let sandboxReadiness: Awaited<ReturnType<typeof mountLocalBuiltinTools>>['sandboxReadiness'];
  if (runtime.context.personalLocalRuns && meetingSkillService) {
    const runs = runtime.context.personalLocalRuns;
    localPermissionStorage = await SqliteCapabilityPermissionStorage.open(
      database,
      runs.store,
      async (tenants) => {
        if (!localAgents) return [];
        const result: { key: string; name: string }[] = [];
        for (const tenant of tenants)
          for (const installation of await localAgents.store.listInstallations(tenant)) {
            if (installation.status !== 'installed') continue;
            const agent = await localAgents.store.getAgent(tenant, installation.agentId);
            if (agent)
              result.push({ key: `agent:${agent.id}:${installation.id}`, name: agent.name });
          }
        return result;
      }
    );
    localPermissions = new CapabilityPermissions(
      localPermissionStorage,
      (id) => {
        const registered = runtime.harness.capabilityCatalog.list(id);
        const registeredIds = new Set(registered.map((definition) => definition.id));
        return [
          ...registered,
          ...(applicationExecution?.permissionCatalog() ?? []).filter(
            (definition) => !registeredIds.has(definition.id)
          ),
          ...dataChatCapabilities
            .map((capability) => ({
              id: capability.id,
              capability: capability.id,
              title:
                typeof capability.display?.operation === 'string'
                  ? capability.display.operation
                  : capability.id,
              description: capability.display?.summary ?? '',
              domain: '数据',
              sideEffect: capability.sideEffect,
              schema: capability.inputSchema!,
              registered: true
            }))
            .filter((definition) => !registeredIds.has(definition.id)),
          ...Object.entries({
            read: '读取通讯录',
            create: '新建联系人',
            update: '修改联系人',
            delete: '删除联系人'
          })
            .map(([operation, title]) => ({
              id: `directory.${operation}`,
              capability: `directory.${operation}`,
              title,
              description: title,
              domain: '成员与通讯录',
              sideEffect: operation === 'read' ? ('none' as const) : ('idempotent' as const),
              schema: { type: 'object', properties: {} },
              registered: true
            }))
            .filter((definition) => !registeredIds.has(definition.id)),
          ...Object.entries({
            read: '读取项目',
            create: '创建项目',
            manage: '管理项目',
            'files.read': '读取项目文件',
            'files.write': '修改项目文件',
            execute: '执行项目程序',
            git: '项目版本管理'
          }).map(([operation, title]) => ({
            id: `projects.${operation}`,
            capability: `projects.${operation}`,
            title,
            description: title,
            domain: '项目与代码',
            sideEffect:
              operation === 'read' || operation === 'files.read'
                ? ('none' as const)
                : ('idempotent' as const),
            schema: { type: 'object', properties: {} },
            registered: true
          })),
          ...Object.entries({
            read: '读取白板',
            create: '新建和导入白板',
            edit: '编辑白板',
            notes: '整理和编辑笔记',
            share: '分享给会话',
            export: '导出白板和笔记'
          }).map(([operation, title]) => ({
            id: `whiteboard.${operation}`,
            capability: `whiteboard.${operation}`,
            title,
            description: title,
            domain: '白板',
            sideEffect: operation === 'read' ? ('none' as const) : ('idempotent' as const),
            schema: { type: 'object', properties: {} },
            registered: true
          })),
          ...Object.entries({
            read: '读取会议',
            capture: '录音和保存转写',
            organize: '整理会议记录',
            research: '会议跟进'
          }).map(([operation, title]) => ({
            id: `meeting.${operation}`,
            capability: `meeting.${operation}`,
            title,
            description: title,
            domain: '会议',
            sideEffect: operation === 'read' ? ('none' as const) : ('idempotent' as const),
            schema: { type: 'object', properties: {} },
            registered: true
          })),
          ...Object.entries({
            read: '读取文档',
            create: '新建和导入文档',
            edit: '编辑文档',
            review: '文档提案',
            export: '导出文档',
            templates: '管理模板和品牌',
            defaults: '保存文档默认值'
          }).map(([operation, title]) => ({
            id: `documents.${operation}`,
            capability: `documents.${operation}`,
            title,
            description: title,
            domain: '文档',
            sideEffect: operation === 'read' ? ('none' as const) : ('idempotent' as const),
            schema: { type: 'object', properties: {} },
            registered: true
          })),
          {
            id: 'files.import',
            capability: 'files.import',
            title: '导入会话附件',
            description: '将选择的附件保存到当前本机所有者，供会话引用。',
            domain: '文件',
            sideEffect: 'external-unknown' as const,
            schema: { type: 'object', properties: {} },
            registered: true
          },
          ...sessionApplicationDefinitions
        ]
          .filter((definition) => id === undefined || definition.id === id)
          .map((definition) => ({
            ...definition,
            ...externalDiscovery?.capabilityAvailability(definition.id),
            ...sandboxReadiness?.capabilityAvailability(definition.id)
          }));
      },
      {
        async refresh(ids?: readonly string[]) {
          if (!ids || ids.includes('project.process.run')) await sandboxReadiness?.refresh();
          if (
            !ids ||
            ids.some((id) => id.startsWith('app.') && !applicationExecution?.target.canExecute(id))
          )
            await applicationExecution?.refresh();
        }
      }
    );
    const applicationOwner = (await owners.current())!;
    const applicationMapping = await findNativeAgendaApplication(runtime.context.appStore.catalog, {
      kind: 'local-owner',
      id: applicationOwner.ownerId
    });
    if (!applicationMapping) throw new Error('agenda_application_mapping_required');
    const resolveDataSourceDependencies: ReturnType<typeof appStoreDataDependencies> = async (
      run,
      capability,
      args
    ) => {
      if (!hasDataSourceDependencies(capability)) return null;
      if (!localDataDependencies) throw new Error('application_dependency_source_unavailable');
      return localDataDependencies(run, capability, args);
    };
    resolveDataSourceDependencies.executing = async (run, capability, args, origin) => {
      if (!hasDataSourceDependencies(capability)) return null;
      if (!localDataDependencies) throw new Error('application_dependency_source_unavailable');
      return localDataDependencies.executing?.(run, capability, args, origin) ?? null;
    };
    resolveDataSourceDependencies.recorded = async (run, capability, args, evidence) => {
      if (!hasDataSourceDependencies(capability)) return null;
      if (!localDataDependencies) throw new Error('application_dependency_source_unavailable');
      return localDataDependencies.recorded?.(run, capability, args, evidence) ?? null;
    };
    resolveDataSourceDependencies.historical = async (...args) => {
      // Static Data calls and metadata receipts also require their original
      // declaration; the live-source subset is deliberately insufficient here.
      if (!Object.hasOwn(dataChatSchemas, args[2])) return null;
      if (!localDataDependencies) throw new Error('application_dependency_source_unavailable');
      return localDataDependencies.historical?.(...args) ?? null;
    };
    resolveDataSourceDependencies.maintenance = async (...args) => {
      if (!Object.hasOwn(dataChatSchemas, args[2])) return null;
      if (!localDataDependencies) throw new Error('application_dependency_source_unavailable');
      return localDataDependencies.maintenance?.(...args) ?? null;
    };
    const dataScope = applicationPermissionScope(applications, 'keeco.data', '本机资料与数据');
    const filesScope = applicationPermissionScope(
      applications,
      'keeco.files',
      '本机个人文件与会话附件'
    );
    const documentsScope = applicationPermissionScope(
      applications,
      'keeco.documents',
      '本机个人文档与模板'
    );
    const todoScope = applicationPermissionScope(applications, 'keeco.todos', '本机个人待办');
    const notificationScope = applicationPermissionScope(
      applications,
      'keeco.notifications',
      '本机通知'
    );
    const currentApplicationScope = async (
      principal: import('@keeco/agent-runtime').ExecutionPrincipal,
      capability: string,
      retained?: ApplicationPermissionScope,
      onlyReprepared = false
    ) => {
      retained = retained ? structuredClone(retained) : undefined;
      if (!(await connectionActorActive(principal))) return null;
      const domain = applicationDomain(capability);
      if (!domain) return null;
      if (
        domain === 'notifications' ||
        domain === 'todos' ||
        domain === 'files' ||
        domain === 'documents' ||
        domain === 'data'
      ) {
        const ownerId = principal.localOwnerAuthentication?.ownerId;
        return ownerId
          ? (domain === 'data'
              ? dataScope
              : domain === 'documents'
                ? documentsScope
                : domain === 'todos'
                  ? todoScope
                  : domain === 'files'
                    ? filesScope
                    : notificationScope
            ).current(ownerId, capability, retained, onlyReprepared)
          : null;
      }
      const host = {
        computer: undefined,
        data: undefined,
        projects: runtime.context.appStore.projectsHost,
        directory: runtime.context.appStore.directoryHost,
        whiteboard: runtime.context.appStore.whiteboardHost,
        meeting: runtime.context.appStore.meetingHost,
        sessions: runtime.context.appStore.sessionsHost,
        documents: undefined,
        agenda: runtime.context.appStore.agendaHost
      }[domain];
      const destination = {
        computer: '本机设备操作',
        data: '本机资料与数据',
        projects: '本机项目与代码',
        directory: '本机个人通讯录',
        whiteboard: '本机白板选区',
        meeting: '本机会议记录',
        sessions: '本机会话与消息',
        documents: '本机个人文档与模板',
        files: '本机个人文件与会话附件',
        notifications: '本机通知',
        todos: '本机个人待办',
        agenda: ['agenda.events.update', 'agenda.events.delete'].includes(capability)
          ? '已授权的外部日历'
          : '本机个人日程'
      }[domain];
      if (retained) {
        // retains owns fresh current admission and the original revision guard;
        // doing a separate admission immediately before it would duplicate that work.
        if (
          retained.ownerId !== principal.localOwnerAuthentication?.ownerId ||
          retained.destination !== destination ||
          !(await host?.retains(capability, retained, onlyReprepared))
        )
          return null;
        return retained;
      }
      const admitted = await host?.admitted(capability);
      if (!admitted || admitted.scope.owner.kind !== 'local-owner') return null;
      return {
        ownerId: admitted.scope.owner.id,
        installationId: admitted.installation.id,
        revisionId: admitted.revision.id,
        versionId: admitted.plan.versionId,
        controlRevision: admitted.installation.controlRevision,
        destination
      };
    };
    const invocationScope = applicationInvocationScope(applications);
    const applicationDeclarations = await SqliteApplicationPermissionDeclarations.open(
      database,
      runs.store,
      async (run, capability, retained) => {
        if (!run.binding) return null;
        if (capability.startsWith('app.')) {
          if (!(await connectionActorActive(run.binding.principal))) return null;
          return invocationScope.current(run, capability, retained);
        }
        return currentApplicationScope(run.binding.principal, capability, retained);
      },
      [
        { ownerId: applicationOwner.ownerId, itemId: dataApp.id, domain: 'data' },
        { ownerId: projectsOwner.ownerId, itemId: projectsMapping.item.id, domain: 'projects' },
        { ownerId: todoOwner.ownerId, itemId: directoryMapping.item.id, domain: 'directory' },
        {
          ownerId: applicationOwner.ownerId,
          itemId: whiteboardMapping.item.id,
          domain: 'whiteboard'
        },
        { ownerId: applicationOwner.ownerId, itemId: meetingMapping.item.id, domain: 'meeting' },
        { ownerId: sessionsOwner.ownerId, itemId: sessionsMapping.item.id, domain: 'sessions' },
        { ownerId: applicationOwner.ownerId, itemId: filesApplication.id, domain: 'files' },
        {
          ownerId: applicationOwner.ownerId,
          itemId: documentsApplication.id,
          domain: 'documents'
        },
        { ownerId: applicationOwner.ownerId, itemId: applicationMapping.item.id, domain: 'agenda' },
        { ownerId: applicationOwner.ownerId, itemId: todoApplication.id, domain: 'todos' },
        {
          ownerId: applicationOwner.ownerId,
          itemId: notificationApplication.id,
          domain: 'notifications'
        }
      ],
      resolveDataSourceDependencies,
      async (request, capability, retained) =>
        currentApplicationScope(request.principal, capability, retained)
    );
    applicationDeclarations.bindInstallationPredicates(async (capability, scope) => {
      if (capability.startsWith('app.')) return invocationScope.predicates(capability, scope);
      if (applicationDomain(capability) === 'data') return dataScope.predicates(capability, scope);
      if (applicationDomain(capability) === 'documents')
        return documentsScope.predicates(capability, scope);
      if (applicationDomain(capability) === 'files')
        return filesScope.predicates(capability, scope);
      if (applicationDomain(capability) === 'todos') return todoScope.predicates(capability, scope);
      if (applicationDomain(capability) === 'notifications')
        return notificationScope.predicates(capability, scope);
      // Other domain owners are replaced independently; the declaration layer
      // never reads their storage or translates their application records.
      const owner = { kind: 'local-owner' as const, id: scope.ownerId };
      const storage = runtime.context.appStore.installations;
      const record = await storage.get(owner, scope.installationId);
      if (
        !record ||
        !record.target ||
        record.controlRevision !== scope.controlRevision ||
        !storage.useCommitGuards
      )
        throw new Error('application_installation_stale');
      return storage.useCommitGuards(
        record,
        {
          owner,
          target: record.target,
          supported: [{ itemId: record.itemId, versionId: scope.versionId }]
        },
        scope.revisionId
      );
    });
    applicationDeclarations.bindReadRecovery(async (run, capability, original) =>
      run.binding
        ? currentApplicationScope(run.binding.principal, capability, original, true)
        : null
    );
    localPermissions.attachApplications(applicationDeclarations);
    sessionApplicationGuard = sessionApplicationGuardOf(localPermissions);
    if (options.hostProfile !== 'mobile') {
      projectApplicationGuard = projectApplicationGuardOf(
        appStoreApplicationPolicy({
          db: database,
          installations: runtime.context.appStore.installations,
          permissions: localPermissions,
          host: () => runtime.context.appStore.projectsHost,
          unavailable: () =>
            Object.assign(new Error('项目暂不可用，请重试。'), {
              statusCode: 409,
              applicationPublicMessage: '项目暂不可用，请重试。'
            })
        })
      );
      localFolders?.attachApplicationGuard(projectApplicationGuard);
    }
    const applicationHostExecution = new ApplicationHostExecution({
      applications,
      invocation: () => {
        if (!localApplicationInvocation) throw new Error('application_invocation_unavailable');
        return localApplicationInvocation;
      },
      todos: () => runtime.context.personalTodos,
      notifications: () => runtime.context.notifications,
      files: () => runtime.context.personalFiles,
      documents: () => runtime.context.office,
      owner: () => owners.current()
    });
    localApplicationInvocation = new SqliteApplicationInvocation(
      database,
      runs.store,
      localPermissions,
      agendaPrincipalOf,
      withLocalBindingCommitGuard,
      observeCalendar ? calendarDecisionGuard(sessions.store, observeCalendar) : undefined,
      (run, tool) => applicationHostExecution.operation(run, tool)
    );
    localMemory = await openLocalMemory({
      app,
      context: runtime.context,
      db: database,
      runs: runs.store,
      sessions: sessions.store,
      permissions: localPermissions,
      projects,
      actor: resolveActor
    });
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/memory',
      projection: memoryProjection,
      plugin: runtimePluginControls.wrap(
        'keeco.memory',
        createMemoryPlugin({
          core: () => localMemory!.reopen(),
          async start(ctx) {
            await ctx.plugin(
              createMemoryContextPlugin({
                memory: localMemory!.provider,
                composer: runtime.agentContext,
                queryFor: async (request) =>
                  (await runs.store.getRun(request.runId))?.input.prompt ?? ''
              })
            );
            ctx.effect(
              () =>
                runtime.agentContext.addContributor(memoryWriteContributor(localMemory!.provider)),
              'local-memory-write-policy'
            );
          }
        })
      ),
      config: {}
    });
    {
      applicationSessions = new ApplicationSessionAuthority({
        applications,
        instruction: (source) => applicationSkills.load(source),
        reference: (source, path) => applicationSkills.reference(source, path),
        metadata: (source) => {
          const agent = applicationAgents.metadata(source);
          if (agent) return agent;
          if (!applicationExecution) throw new Error('application_execution_unavailable');
          return applicationExecution.metadata(source);
        },
        owner: async (principal) => {
          const current = await owners.current();
          if (
            !current ||
            !appStoreCredentialAuthority ||
            principal.subject.kind !== 'user' ||
            principal.subject.id !== current.userId ||
            principal.tenantId !== current.tenantId ||
            principal.workspaceId !== config.runtime.workspaceId ||
            principal.localOwnerAuthentication?.ownerId !== current.ownerId ||
            principal.localOwnerAuthentication.deviceId !== current.deviceId
          )
            return null;
          return appStoreCredentialAuthority.consumeOwner(
            { kind: 'local-owner', id: current.ownerId },
            current.deviceId,
            async () => ({ kind: 'local-owner' as const, id: current.ownerId })
          );
        },
        // Selection admits this exact source for a task. The existing approval
        // policy and assertCall still authorize every actual invocation.
        authorize: async (principal, source) => {
          // Selecting an owned prepared instruction only allows reading its immutable bytes.
          // It never approves scripts, connections or tool execution.
          if (source.capability.kind === 'instruction') return true;
          const agent = applicationAgents.metadata(source);
          if (agent) {
            if (!localPermissions || !localTools?.canExecute(agent.id)) return false;
            const component = source.version.definition.components.find(
              (entry) => entry.key === source.binding.componentKey
            );
            if (component?.driver !== 'agent-adapter' || principal.subject.kind !== 'user')
              return false;
            return externalAgentAuthorized(
              localPermissions,
              principal.subject.id,
              externalAgentProviderSchema.parse(component.adapter)
            );
          }
          if (!applicationExecution || !localPermissions) return false;
          const capability = `app.${source.capability.id}`;
          // Discovery registers missing exports. Revalidating an active call
          // must not rescan every installed App on each resource fence; the
          // source resolver and policy below still check current authority.
          if (!applicationExecution.target.canExecute(capability))
            await applicationExecution.refresh();
          if (!applicationExecution.target.canExecute(capability)) return false;
          const operation = applicationHostExecution.resolve(source);
          if (
            operation &&
            (
              await localPermissions.contexts(
                permissionSource(principal),
                operation.capability,
                localPermissions.applicationPolicyKey(operation.capability)
              )
            ).mode === 'deny'
          )
            return false;
          const policy = await localPermissions.contexts(permissionSource(principal), capability);
          return (
            policy.mode !== 'deny' &&
            policy.contexts.some((context) => context.tenantId === principal.tenantId)
          );
        }
      });
      applicationExecution = new ApplicationExecution({
        applications,
        ...(applicationMcp ? { mcp: applicationMcp } : {}),
        host: applicationHostExecution,
        sessions: applicationSessions,
        runs: runs.store,
        database,
        permissions: localPermissions,
        owner: async () => {
          const current = await owners.current();
          return current
            ? { owner: { kind: 'local-owner', id: current.ownerId }, tenantId: current.tenantId }
            : null;
        },
        register: (definitions) => runtime.harness.registerCapabilityTools(definitions)
      });
      app.addHook('onClose', () => applicationExecution!.close());
      await applicationExecution.refresh();
    }
    const nativeRunFor = createSqliteLedgerNativeRunResolver(database, runs.store);
    if (!runtime.context.get('memory')) {
      localMemory.core.close();
      await localMemory.core.drain();
    }
    runtime.context.effect(
      () =>
        runtime.agentContext.addInputGuard(
          coreMemoryInputGuard(
            runs.store,
            () => localMemory!.provider,
            () => localSessionEvidence
          )
        ),
      'local-memory-input'
    );
    runtime.harness.registerContextEntries([
      {
        kind: 'references',
        composer: runtime.agentContext,
        requestFor: nativeReferenceRequest(nativeRunFor),
        timeoutMs: 5_000,
        required: true
      }
    ]);
    const localBuiltins = await mountLocalBuiltinTools({
      ...(projectApplicationGuard ? { projectApplication: projectApplicationGuard } : {}),
      ...(sessionApplicationGuard ? { sessionApplication: sessionApplicationGuard } : {}),
      documentAccess,
      ...(options.hostKey?.resolveSystemProxy
        ? { resolveSystemProxy: (url: string) => options.hostKey!.resolveSystemProxy!(url) }
        : {}),
      db: database,
      context: runtime.context,
      runs: runs.store,
      permissions: localPermissions,
      artifacts,
      config,
      root: layout.root
    });
    applicationProjectSource = async (input, value) => {
      const command = z.strictObject({ projectId: z.string().optional() }).parse(value);
      const sessionId = input.invocation.sessionId;
      if (!sessionId || !localFolders) throw new Error('app_host_local_project_required');
      const actor = {
        tenantId: input.invocation.principal.tenantId,
        userId: input.invocation.principal.subjectId
      };
      await input.assertCurrent();
      const target = await localBuiltins.projectFileTarget(actor, sessionId);
      if (command.projectId && command.projectId !== target.projectId)
        throw new Error('app_host_project_not_in_session');
      const access = await localFolders.access(actor, target.projectId);
      await access.validate();
      await input.assertCurrent();
      return { projectId: target.projectId, root: access.path };
    };
    withApplicationBrowser = async (input, task) => {
      const resourceId = input.arguments.resourceId;
      const sessionId = input.invocation.sessionId;
      if (typeof resourceId !== 'string' || !sessionId)
        throw new Error('app_engine_session_resource_required');
      const subjectId = await localBuiltins.directory.subjectOfUser(
        input.invocation.principal.subjectId
      );
      if (!subjectId) throw new Error('app_engine_resource_owner_required');
      const association = async () => {
        await input.assertCurrent();
        const configuration = applicationEngineRegistrations.get(input.executableId)?.configuration;
        if (configuration?.projectId) {
          if (!localFolders) throw new Error('app_engine_source_unavailable');
          const source = await localFolders.access(
            {
              tenantId: input.invocation.principal.tenantId,
              userId: input.invocation.principal.subjectId
            },
            configuration.projectId
          );
          await source.validate();
          if (source.path !== configuration.sourceRoot)
            throw new Error('app_engine_source_changed');
        }
        const resources = await localBuiltins.interactionStore.listSessionResources({
          ownerSubjectId: subjectId,
          sessionId,
          limit: 100
        });
        if (
          !resources.some((resource) => resource.id === resourceId && resource.kind === 'browser')
        )
          throw new Error('app_engine_resource_not_in_session');
      };
      await association();
      const readOnlyBrowser = applicationEngineRegistrations.get(
        input.executableId
      )?.readOnlyBrowser;
      const admission = await localBuiltins.browser.service.applicationResourceAdmission({
        subjectId,
        resourceId,
        readOnly:
          typeof readOnlyBrowser === 'function' ? readOnlyBrowser(input) : readOnlyBrowser === true
      });
      if (admission.binding.providerId !== 'playwright')
        throw new Error('app_engine_local_browser_required');
      const assertCurrent = async () => {
        await association();
        await admission.assertCurrent();
      };
      return localBuiltins.browser.provider.borrowApplicationPage(
        admission.binding,
        assertCurrent,
        (page) => task(page, assertCurrent)
      );
    };
    if (localFolders && localBuiltins.localCoding) {
      // The Run service has opened its ledger and the mounted file owner has
      // finished migrating its evidence. Other local hosts retain the base port.
      localFolderRunLedger = new LocalFolderRunLedger(database, runs.store);
      applicationDeclarations.bindFolderWriteRecovery((...args) =>
        originalFolderWrite(database, ...args)
      );
    }
    sandboxReadiness = localBuiltins.sandboxReadiness;
    runtime.context.effect(
      () =>
        runtime.agentContext.addContributor(
          projectContextContributor(
            localProjectContextSource({
              ...(projectApplicationGuard ? { application: projectApplicationGuard } : {}),
              projects,
              files: { target: localBuiltins.projectFileTarget },
              materials: localBuiltins.materials
            })
          )
        ),
      'local-project-context'
    );
    if (runtime.context.peerConnections) {
      const transfers = new ResumableMaterialTransfer(
        database,
        join(layout.root, 'material-transfers'),
        materials
      );
      await transfers.initialize();
      const peerAuthority: PeerFileAuthority = async (run, capability, args, callId) => {
        if (!localPermissions) throw new Error('peer_execution_authority_unavailable');
        const live = await runs.store.getRun(run.id);
        if (
          !live?.binding ||
          live.status !== 'running' ||
          live.barrier.active ||
          live.binding.closureDigest !== run.binding?.closureDigest ||
          !live.binding.tools.some(
            (tool) => tool.capability === capability && tool.capabilityVersion === '1.0.0'
          ) ||
          !live.input.sessionContext ||
          live.input.sessionContext.sessionId !== run.input.sessionContext?.sessionId ||
          !(await runs.store.revalidateSessionRun?.(live.id))?.ok
        )
          throw new Error('peer_execution_authority_invalid');
        await localPermissions.assertCall(live, capability, args, callId);
        const principal = live.input.principal;
        if (!principal || principal.subject.kind !== 'user')
          throw new Error('peer_execution_user_required');
        const identity = await localPermissions.identity(permissionSource(principal));
        const audience = await sessions.store.listMemberships(
          { tenantId: principal.tenantId },
          live.input.sessionContext.sessionId
        );
        // The peer grant authorizes this account's copy, not unrelated session members.
        if (
          audience.some(
            (member) =>
              member.status === 'active' &&
              member.principalType === 'human' &&
              member.principalId !== principal.subject.id
          )
        )
          throw new Error('peer_material_audience_denied');
        return {
          ownerId: identity.subjectId,
          tenantId: principal.tenantId,
          userId: principal.subject.id
        };
      };
      const filesFiber = runtime.context.plugin(
        createPeerFilesPlugin({
          transfers,
          authority: peerAuthority,
          policy: materialPolicy,
          actor: async () => {
            const actor = await resolveActor();
            return actor?.ownerId ? { ...actor, ownerId: actor.ownerId } : null;
          },
          projects,
          files: () => runtime.context.localCoding?.files
        })
      );
      await filesFiber;
      const replicas = new SqliteSyncReplicas(database);
      await replicas.initialize();
      const peerSyncDomains = localPeerMemorySync({
        query: syncQuery,
        core: () => localMemory?.core,
        actor: resolveActor
      });
      const peerSync = new LocalPeerSync({
        content: new LocalPeerSyncContent({
          assertArtifactTransferable: whiteboardMaterial.assertTransferable,
          documentAccess,
          peer: runtime.context.peerConnections.service,
          transfers,
          policy: materialPolicy,
          artifacts,
          documents: localBuiltins.documents,
          runs: runs.store,
          replicas,
          memory: () => localMemory?.core,
          sessions: {
            store: sessions.store,
            context: () => sessionContext,
            workspaceId: config.runtime.workspaceId,
            attachmentMetadata: async (actor, id) => {
              await whiteboardMaterial.assertTransferable(actor, id);
              return sessionAttachments.metadata(actor, id);
            }
          }
        }),
        peer: runtime.context.peerConnections.service,
        replicas,
        actor: async () => {
          const actor = await resolveActor();
          return actor?.ownerId ? { ...actor, ownerId: actor.ownerId } : null;
        },
        prepareSelection: async (actor, selection) => {
          if (selection.resourceKind === 'session' && selection.includeContent)
            for (const id of selection.resourceIds) {
              await sessionMessages?.reconcile({ tenantId: actor.tenantId }, id);
              await new SessionItemProjection({ store: sessions.store }).advance(
                { tenantId: actor.tenantId },
                id
              );
            }
        },
        catalog: () =>
          new SyncService({
            state: syncState,
            handoff: handoffs,
            domains: buildSyncDomains({
              ...peerSyncDomains,
              placeholder: sqlitePlaceholder,
              kinds: ['session', 'artifact', 'model-config', 'document', 'memory'],
              documentSourceTable: 'document_sync_heads',
              clock: () => Promise.resolve(Date.now()),
              maxTransactionDurationMs: 0,
              timeParam: sqliteTimeParam
            }),
            governance: handoffGovernance,
            pageLimit: 200
          }),
        reset: (scope, checkpoint) => syncState.deleteCursor(scope, checkpoint),
        service: (selection, binding) => {
          const selected = buildSyncDomains({
            ...peerSyncDomains,
            placeholder: sqlitePlaceholder,
            kinds: ['session', 'artifact', 'model-config', 'document', 'memory'],
            documentSourceTable: 'document_sync_heads',
            selection: { [selection.resourceKind]: { resourceIds: selection.resourceIds } },
            clock: () => Promise.resolve(Date.now()),
            maxTransactionDurationMs: 0,
            timeParam: sqliteTimeParam
          });
          const domain = selected[selection.resourceKind];
          if (domain)
            selected[selection.resourceKind] = {
              projectionGeneration: `${domain.projectionGeneration}:${binding}`,
              snapshot: (scope, request) => domain.snapshot(scope, request),
              incremental: (scope, request) => domain.incremental(scope, request),
              highWater: (scope) => domain.highWater(scope)
            };
          return new SyncService({
            state: syncState,
            handoff: handoffs,
            domains: selected,
            governance: handoffGovernance,
            pageLimit: 32
          });
        }
      });
      const documentHandoff = new LocalDocumentHandoff({
        store: handoffs,
        documents: localBuiltins.documents,
        nodeId: () => runtime.context.peerConnections.service.authorityNodeId(),
        governance: handoffGovernance
      });
      await runtime.context.personalLocalRuns?.store.installSessionAuthorityHandoffFence(database);
      const sessionHandoffOwner = new SqliteSessionHandoff(database, sessions.store, {
        workspaceId: config.runtime.workspaceId,
        nodeId: () => runtime.context.peerConnections.service.authorityNodeId(),
        assertRunsStopped: async (actor, id) => {
          const ledger = runtime.context.personalLocalRuns;
          if (!ledger) throw new Error('session_handoff_execution_unavailable');
          await ledger.store.assertSessionAuthorityHandoffReady(actor.tenantId, id);
        },
        capture: async (actor, id) => {
          const session = await sessions.store.getSession(actor, id);
          const members = await sessions.store.listMemberships(actor, id);
          if (!session) throw new Error('session_handoff_not_owned');
          const position = readingPositionOf(session, members, 'human', actor.userId);
          if (!position) throw new Error('session_handoff_not_owned');
          const snapshot = await sessionContext.buildSnapshot(actor, id, { position });
          const content = await sessionContentReferences(snapshot.sections, (attachment) =>
            sessionAttachments.metadata(actor, attachment)
          );
          return {
            version: 1,
            resourceKind: 'session',
            resourceId: id,
            revision: Math.max(1, session.nextEventSeq),
            title: session.title,
            contentRefs: content.contentRefs,
            context: content.sections.map((section) => ({
              role: section.role,
              text: section.text,
              inputId: null,
              ...(section.summarySource ? { summarySource: section.summarySource } : {}),
              ...(section.attachmentVersionIds?.length
                ? { attachmentVersionIds: [...section.attachmentVersionIds] }
                : {})
            }))
          };
        },
        assertMaterials: async (actor, refs) => {
          for (const ref of refs) {
            const artifact = await artifacts.get(actor.tenantId, ref.resourceId);
            if (await isPersonalFileArtifact(meta, actor, artifact))
              await readPersonalArtifact(actor, ref.resourceId, async () => undefined);
            if (
              artifact.createdBy !== actor.userId ||
              artifact.status !== 'available' ||
              artifact.digest !== ref.digest
            )
              throw new Error('session_handoff_material_unavailable');
          }
        }
      });
      await sessionHandoffOwner.initialize();
      const sessionHandoff = new LocalSessionHandoff({
        store: handoffs,
        sessions: sessionHandoffOwner,
        nodeId: () => runtime.context.peerConnections.service.authorityNodeId(),
        governance: handoffGovernance
      });
      const memoryHandoff = new LocalMemoryHandoff({
        store: handoffs,
        core: () => localMemory!.core,
        bindAccess: (check) => localMemory!.bindHandoffAccess(check),
        actor: async () => {
          const actor = await resolveActor();
          return actor?.ownerId ? { ...actor, ownerId: actor.ownerId } : null;
        },
        nodeId: () => runtime.context.peerConnections.service.authorityNodeId(),
        governance: handoffGovernance
      });
      const artifactHandoff = new LocalArtifactHandoff({
        authorizeSource: (actor, id, action) =>
          readPersonalArtifact(actor, id, async () => {
            await whiteboardMaterial.assertTransferable(actor, id);
            return action();
          }),
        store: handoffs,
        artifacts,
        nodeId: () => runtime.context.peerConnections.service.authorityNodeId(),
        governance: handoffGovernance
      });
      await runtime.context.plugin(
        createPeerHandoffPlugin(
          new LocalPeerHandoff({
            documentAccess,
            artifactRead: (actor, id, action) =>
              readPersonalArtifact(actor, id, async () => {
                await whiteboardMaterial.assertTransferable(actor, id);
                return action();
              }),
            peer: runtime.context.peerConnections.service,
            store: handoffs,
            handoff: documentHandoff,
            documents: localBuiltins.documents,
            transfers,
            artifacts,
            policy: materialPolicy,
            resourceHandoffs: {
              session: {
                handoff: sessionHandoff,
                read: (actor, id) => sessionHandoffOwner.read(actor, id)
              },
              memory: {
                handoff: memoryHandoff,
                read: (actor, id) =>
                  localMemory!.core.authorityHandoff.read(
                    { user: { id: actor.userId, tenantId: actor.tenantId } },
                    id
                  )
              },
              artifact: {
                handoff: artifactHandoff,
                read: async (actor, id) => {
                  const record = await readPersonalArtifact(actor, id, () =>
                    artifacts.get(actor.tenantId, id)
                  );
                  if (record.createdBy !== actor.userId || record.status !== 'available')
                    throw new Error('artifact_handoff_unavailable');
                  return record;
                }
              }
            },
            actor: async () => {
              const actor = await resolveActor();
              return actor?.ownerId ? { ...actor, ownerId: actor.ownerId } : null;
            }
          }),
          peerAuthority
        )
      );
      const syncFiber = runtime.context.plugin(createPeerSyncPlugin(peerSync, peerAuthority));
      await syncFiber;
      const replicaSweep = setInterval(() => {
        void replicas.sweep(new Date().toISOString()).catch(() => undefined);
      }, 60000);
      replicaSweep.unref();
      app.addHook('onClose', async () => {
        clearInterval(replicaSweep);
        await syncFiber.dispose();
      });
      app.addHook('onClose', async () => {
        await filesFiber.dispose();
      });
    }
    const fileAuthority = localFilesAuthority({
      applications,
      authorization: runtime.context.authorization,
      owner: () => owners.current(),
      hostProfile: options.hostProfile ?? 'desktop',
      fence: async () => {
        await database.query('SELECT 1');
      },
      policy: async (ownerId, capability, action) => {
        const actor = await resolveActor();
        if (!localPermissions || !actor || actor.ownerId !== ownerId)
          throw Object.assign(new Error('文件权限服务暂不可用。'), {
            statusCode: 503,
            applicationPublicMessage: '文件权限服务暂不可用。'
          });
        return localPermissions.withApplicationPolicy(actor.userId, capability, action);
      }
    });
    localFileAdmission = fileAuthority.admission;
    localFileInput = fileAuthority.input;
    const documentsAuthority = localDocumentsAuthority({
      applications,
      authorization: runtime.context.authorization,
      owner: () => owners.current(),
      hostProfile: options.hostProfile ?? 'desktop',
      fence: async () => {
        await database.query('SELECT 1');
      },
      runtime: async (action) => {
        const control = await runtimePluginControls.authorizationSnapshot('keeco.office');
        if (!control) throw new Error('office_control_unavailable');
        return database.withCommitGuard(
          [
            {
              sql: "SELECT scope_key FROM runtime_plugin_controls WHERE scope_key=? AND plugin_key=? AND revision=? AND enabled=1 AND phase='idle'",
              params: [control.scopeKey, control.key, control.revision],
              expectRows: 1
            }
          ],
          action
        );
      },
      policy: async (ownerId, capability, action) => {
        const actor = await resolveActor();
        if (!localPermissions || !actor || actor.ownerId !== ownerId)
          throw new Error('documents_policy_unavailable');
        return localPermissions.withApplicationPolicy(actor.userId, capability, action);
      },
      fileInput: fileAuthority.input
    });
    localDocumentInput = documentsAuthority.input;
    const localDocuments = await mountLocalDocumentFiles({
      reviewPublication: await createLocalOfficePublicationReview({
        db: database,
        runs: runs.store,
        guard: guardSessionModelInputs,
        gateway: async () => {
          const services = catalogServices.get();
          return services && secrets
            ? {
                catalog: services.catalog,
                credentials: new ProviderCredentialResolver(await secrets.box())
              }
            : null;
        },
        sources: async (run) => {
          const current = run.input.sessionContext;
          if (!current) return [run.input.prompt];
          const scope = { tenantId: run.tenantId };
          const session = await sessions.store.getSession(scope, current.sessionId);
          const members = await sessions.store.listMemberships(scope, current.sessionId);
          const position =
            session &&
            readingPositionOf(session, members, 'human', run.input.principal!.subject.id);
          if (!position) throw new Error('office_review_history_unavailable');
          const snapshot = await sessionContext.buildSnapshot(scope, current.sessionId, {
            position,
            ...(current.answeringInputSeq !== undefined
              ? { beforeInputSeq: current.answeringInputSeq + 1 }
              : {})
          });
          const sources = [
            ...snapshot.sections
              .filter((section) => section.role === 'input')
              .map((section) => section.text),
            run.input.prompt
          ];
          const attachmentIds = new Set(
            snapshot.sections
              .filter((section) => section.role === 'input')
              .flatMap((section) => section.attachmentVersionIds ?? [])
          );
          // Only steering actually adopted by this Run can extend its sources.
          // A queued message for a later Run is not publication authority.
          let afterSeq = current.answeringInputSeq ?? 0;
          for (;;) {
            const page = await sessions.admission.listInputs(scope, current.sessionId, {
              afterSeq,
              limit: 1000
            });
            for (const input of page) {
              const claim = input.claim as { adoptedByRun?: string } | null;
              if (
                input.kind === 'steer' &&
                claim?.adoptedByRun === run.id &&
                ['applied', 'processed'].includes(input.status) &&
                input.inputSeq >= position.historyFromInputSeq
              ) {
                sources.push(
                  typeof input.content === 'string' ? input.content : JSON.stringify(input.content)
                );
                for (const id of input.attachmentVersionIds) attachmentIds.add(id);
              }
            }
            if (page.length < 1000) break;
            afterSeq = page[page.length - 1]!.inputSeq;
          }
          const actor = { tenantId: run.tenantId, userId: run.input.principal!.subject.id };
          for (const id of attachmentIds) {
            const validate = async () => {
              if (!(await runs.store.revalidateSessionRun(run.id))?.ok)
                throw new Error('office_review_source_access_changed');
            };
            const attachment = await sessionAttachments.read(actor, id);
            const parser = attachmentParsing;
            const material = await prepareAttachmentInput({
              attachment,
              protocol: '',
              ...(parser
                ? {
                    understand: () =>
                      documentAccess(actor, 'read', validate, () =>
                        parser.understandAttachment(actor, id)
                      ),
                    extractText: () =>
                      documentAccess(actor, 'read', validate, () =>
                        parser.extractAttachmentText(actor, id)
                      )
                  }
                : {})
            });
            // A filename/native placeholder is never evidence of file contents.
            if (material.contentParts.some((part) => part.type !== 'text'))
              throw new Error('office_review_source_requires_visual_reading');
            sources.push(material.text);
            await validate();
          }
          return sources;
        }
      }),
      documentsAuthority,
      fileAuthority,
      fileCanManage: async (invocation, actor) => {
        if (options.hostProfile === 'mobile') return false;
        // Availability is independent from read admission; a denied manage policy never hides files.
        try {
          return await fileAuthority.admission(
            invocation,
            actor,
            'files.manage',
            {},
            async () => true
          );
        } catch (error) {
          if (
            error &&
            typeof error === 'object' &&
            'statusCode' in error &&
            error.statusCode === 403
          )
            return false;
          throw error;
        }
      },
      app,
      context: runtime.context,
      composition: runtime.composition,
      db: database,
      documents: localBuiltins.documents,
      attachments: sessionAttachments,
      ...(meetingSkillService && artifacts
        ? { skills: meetingSkillService, skillArtifacts: artifacts }
        : {}),
      controls: runtimePluginControls
    });
    localOfficeCatalogReader = localDocuments.readCatalogHistory;
    filesDriver = fileApplicationDriver({
      service: () => runtime.context.personalFiles,
      canManage: options.hostProfile !== 'mobile',
      async probe() {
        const current = await owners.current(),
          entry = runtime.composition.snapshot().find((row) => row.id === 'keeco-personal-files');
        if (
          !current ||
          current.ownerId !== applicationOwner.ownerId ||
          current.deviceId !== applicationOwner.deviceId ||
          runtime.context.personalFiles !== localDocuments.files ||
          !entry?.active ||
          entry.name !== '@keeco/plugins/builtin/files' ||
          runtime.composition.healthIssues(['keeco-personal-files']).length
        )
          throw new Error('app_store_host_unavailable');
        await localDocuments.files.probe();
      }
    });
    if (filesApplication.publication.versionId)
      await applications
        .requestInstallation(applicationOwnerIdentity, applicationHostTarget, {
          requestKey: `builtin.files.${todoOwner.deviceId}`,
          appId: filesApplication.id,
          versionId: filesApplication.publication.versionId,
          configuration: {}
        })
        .catch((error) => {
          if (!(error instanceof Error) || error.message !== 'app_conflict') throw error;
        });
    documentsDriver = documentApplicationDriver({
      service: () => runtime.context.office,
      mobile: options.hostProfile === 'mobile',
      async probe() {
        const current = await owners.current(),
          entry = runtime.composition.snapshot().find((row) => row.id === 'keeco-office');
        if (
          !current ||
          current.ownerId !== applicationOwner.ownerId ||
          current.deviceId !== applicationOwner.deviceId ||
          !entry?.active ||
          entry.name !== '@keeco/plugins/builtin/office' ||
          runtime.composition.healthIssues(['keeco-office']).length
        )
          throw new Error('app_store_host_unavailable');
        await localDocuments.probe();
      }
    });
    if (documentsApplication.publication.versionId)
      await applications
        .requestInstallation(applicationOwnerIdentity, applicationHostTarget, {
          requestKey: `builtin.documents.${todoOwner.deviceId}`,
          appId: documentsApplication.id,
          versionId: documentsApplication.publication.versionId,
          configuration: {}
        })
        .catch((error) => {
          if (!(error instanceof Error) || error.message !== 'app_conflict') throw error;
        });
    sessionDocuments = localBuiltins.documents;
    attachmentParsing = localDocuments;
    let releaseDataCatalog: (() => void) | undefined;
    if (secrets)
      localMcp = await openLocalStandardPlugins({
        commandReady: (id) => commandPlugins.isOwnedReady(id),
        skillReady: (tenantId, revisionId) =>
          skillServices.owner.isRevisionReady(tenantId, revisionId),
        app,
        database,
        artifacts,
        config,
        secrets: () => secrets.box(),
        authorize: async (actor) => {
          const current = await resolveActor();
          return (
            !!current && current.tenantId === actor.tenantId && current.userId === actor.userId
          );
        },
        register: (definitions) => runtime.harness.registerCapabilityTools(definitions),
        runFor: async (input) => {
          input.signal.throwIfAborted();
          if (!input.runtimeSessionId) throw new Error('native_run_context_required');
          const row = (
            await database.query(
              'SELECT run_id FROM agent_session_mappings WHERE runtime_session_id=?',
              [input.runtimeSessionId]
            )
          ).rows[0];
          const run = row ? await runs.store.getRun(String(row.run_id)) : null;
          if (
            !run?.binding ||
            run.status !== 'running' ||
            !(await runs.store.revalidateSessionRun?.(run.id))?.ok
          )
            throw new Error('session_authorization_revoked');
          return run;
        }
      });
    const skillServices = await createLocalSkillServices(
      database,
      artifacts,
      meetingSkillService,
      externalSkillPackages
    );
    const dataApplication = new LocalDataApplicationAuthority({
      applications,
      database,
      currentOwner: () => owners.current(),
      lifetime() {
        const host = runtime.context.dataApplicationHost;
        if (!localData || host?.service !== localData) throw new Error('data_host_unavailable');
        host.assertLive();
        return host;
      }
    });
    const projectFilesOwner = localBuiltins.localCoding?.files;
    const withProjectRead = <T>(
      actor: { tenantId: string; userId: string },
      task: () => Promise<T>
    ) => {
      if (!projectApplicationGuard) throw new Error('project_application_unavailable');
      return projectApplicationGuard.withPermissions(actor, ['projects.files.read'], task);
    };
    // Keep one original application fence around each actual source operation.
    // Its nested folder/path checks still revalidate current permissions and host life.
    const dataProjectFiles: DataProjectFilesPort | undefined = projectFilesOwner
      ? {
          hasProject: async (actor, sessionId) => {
            try {
              await localBuiltins.projectFileTarget(actor, sessionId);
              return true;
            } catch (error) {
              if (
                typeof error === 'object' &&
                error !== null &&
                'message' in error &&
                error.message === 'project_session_required'
              )
                return false;
              throw error;
            }
          },
          files: {
            readBytes: (...args) =>
              withProjectRead(args[0], () => projectFilesOwner.readBytes(...args)),
            sourcePath: (...args) =>
              withProjectRead(args[0], () => projectFilesOwner.sourcePath(...args)),
            list: (...args) => withProjectRead(args[0], () => projectFilesOwner.list(...args))
          },
          target: (...args) =>
            withProjectRead(args[0], () => localBuiltins.projectFileTarget(...args)),
          extract: localDocuments.extractFileText,
          withCachedExtraction: localDocuments.withCachedFileText
        }
      : undefined;
    localData = await mountLocalDataChat({
      application: dataApplication,
      documentAccess,
      skills: skillServices.service,
      app,
      db: database,
      artifacts,
      documents: localBuiltins.documents,
      attachments: sessionAttachments,
      extractAttachmentText: localDocuments.extractAttachmentText,
      ...(dataProjectFiles ? { projectFiles: dataProjectFiles } : {}),
      runs: runs.store,
      permissions: localPermissions,
      standardOwners: {
        'agent-skill': skillServices.owner,
        'session-command': commandPlugins,
        ...(localMcp ? { 'mcp-server': localMcp.owner } : {})
      },

      isMcpOwnedReady: (id) => localMcp?.owner.isOwnedReady(id) ?? false,
      standardReady: (service) => {
        commandPlugins.setService(service);
        localMcp?.setService(service);
      },
      workspaceId: config.runtime.workspaceId,
      publishCapabilities: (target) => {
        releaseDataCatalog?.();
        releaseDataCatalog = target
          ? runtime.harness.registerCapabilityTools(
              dataChatCapabilities.flatMap((capability) =>
                defineNativeTargetToolDefinitions({
                  target,
                  capabilityId: capability.id,
                  withBindingCommitGuard: withLocalBindingCommitGuard,
                  runFor: async (input) => {
                    input.signal.throwIfAborted();
                    if (!input.runtimeSessionId) throw new Error('native_run_context_required');
                    const row = (
                      await database.query(
                        'SELECT run_id FROM agent_session_mappings WHERE runtime_session_id=?',
                        [input.runtimeSessionId]
                      )
                    ).rows[0];
                    const run = row ? await runs.store.getRun(String(row.run_id)) : null;
                    if (!run?.binding || run.status !== 'running')
                      throw new Error('native_run_context_required');
                    return run;
                  }
                })
              )
            )
          : undefined;
      },
      identity: async (userId) => {
        const local = await resolveActor();
        return local && local.userId === userId && local.ownerId
          ? { ownerId: local.ownerId, tenantId: local.tenantId }
          : null;
      },
      gateway: async () => {
        const services = catalogServices.get();
        return services && secrets
          ? {
              catalog: services.catalog,
              credentials: new ProviderCredentialResolver(await secrets.box())
            }
          : null;
      }
    });
    await runtime.composition.mount({
      name: '@keeco/plugins/builtin/data',
      plugin: createDataApplicationHost(localData)
    });
    const dependencyDataHost = localData;
    localDataDependencies = appStoreDataDependencies({
      archiveAccess: { artifacts, permissions: localPermissions },
      directoryAccess: {
        permissions: localPermissions,
        executingCompletion: (run, capability, args, origin) =>
          dependencyDataHost.executingDirectoryCompletion(run, capability, args, origin)
      },
      db: database,
      runs: runs.store,
      owners,
      application: dataApplication,
      withProjectRead,
      ...(dataProjectFiles ? { projectFiles: dataProjectFiles } : {}),
      probe: async () => {
        if (
          localData !== dependencyDataHost ||
          runtime.context.dataApplicationHost?.service !== dependencyDataHost
        )
          throw new Error('application_dependency_source_unavailable');
        return dependencyDataHost.probe();
      }
    });
    if (options.hostProfile !== 'mobile') {
      const service = localData;
      dataDriver = dataApplicationDriver({
        service: () => runtime.context.dataApplicationHost?.service,
        async probe() {
          const owner = await owners.current();
          const entry = runtime.composition.snapshot().find((row) => row.id === 'keeco-data-chat');
          const host = runtime.context.dataApplicationHost;
          if (
            !owner ||
            owner.ownerId !== applicationOwner.ownerId ||
            owner.deviceId !== applicationOwner.deviceId ||
            !entry?.active ||
            entry.name !== '@keeco/plugins/builtin/data' ||
            host?.service !== service ||
            runtime.composition.healthIssues(['keeco-data-chat']).length
          )
            throw new Error('app_store_host_unavailable');
          await host.probe();
        }
      });
      if (dataApp.publication.versionId)
        await applications
          .requestInstallation(applicationOwnerIdentity, applicationHostTarget, {
            requestKey: `builtin.data.${applicationOwner.deviceId}`,
            appId: dataApp.id,
            versionId: dataApp.publication.versionId,
            configuration: {}
          })
          .catch((error) => {
            if (!(error instanceof Error) || error.message !== 'app_conflict') throw error;
          });
    }
    dataRetainer = localDataArtifactRetainer(database);
    localSkills = await openLocalSkills({
      appStore: runtime.context.appStore,
      appStoreCurrent: () => runtime.context.appStore,
      ...(config.skillHub
        ? {
            hubSources: config.skillHub.sources.map(({ publishOrigin, ...source }) => ({
              ...source,
              ...(publishOrigin === undefined ? {} : { publishOrigin })
            }))
          }
        : {}),
      services: skillServices,
      prepareMeetingSkills: (tenantId) => runtime.context.meetingSkills.ensure(tenantId),
      ...(meetingSkillService
        ? {
            prepareOfficeSkills: (tenantId: string) => runtime.context.officeSkills.ensure(tenantId)
          }
        : {}),
      app,
      composition: runtime.composition,
      db: database,
      artifacts,
      standard: localData.host.service,
      actor: resolveActor
    });
    runtime.context.appStore.attachInsights(
      localAppStoreInsights({
        db: database,
        catalog: runtime.context.appStore.catalog,
        currentOwner: () => owners.current(),
        navigation: appStoreUsageNavigation({
          db: database,
          sessions: sessions.store,
          application: () => sessionApplicationGuard,
          currentOwner: () => owners.current()
        })
      })
    );
    if (options.hostProfile !== 'mobile') {
      const service = localSkills.service;
      const incarnation = newEntityId();
      let active = true;
      app.addHook('onClose', async () => {
        active = false;
      });
      runtime.context.appStore.attachSkillHost({
        owner: { kind: 'local-owner', id: applicationOwner.ownerId },
        target: { kind: 'local-device', host: 'desktop', hostId: applicationOwner.deviceId },
        tenantId: applicationOwner.tenantId,
        externalSource: new ExternalSkillAppStoreSource(
          runtime.context.appStore.catalog,
          runtime.context.appStore.externalPublication!.source,
          service,
          async () => {
            const actor = await resolveActor();
            if (!active || !actor || actor.ownerId !== applicationOwner.ownerId) return null;
            const execution = await localExecutionPrincipal(actor);
            const identity = execution.localOwnerAuthentication;
            if (
              !identity ||
              identity.ownerId !== applicationOwner.ownerId ||
              identity.deviceId !== applicationOwner.deviceId
            )
              return null;
            return {
              kind: 'local-owner',
              ownerId: identity.ownerId,
              deviceId: identity.deviceId,
              scope: { tenantId: actor.tenantId, userId: actor.userId },
              proof: identity.proof
            };
          }
        ),
        async authorize(principal) {
          const actor = await resolveActor();
          return (
            active &&
            !principal.peerAccess &&
            principal.subject.kind === 'user' &&
            !!actor &&
            actor.ownerId === applicationOwner.ownerId &&
            actor.tenantId === principal.tenantId &&
            actor.userId === principal.subject.id &&
            (await connectionActorActive(principal))
          );
        },
        async probe() {
          const owner = await owners.current();
          if (
            !active ||
            !owner ||
            owner.ownerId !== applicationOwner.ownerId ||
            owner.deviceId !== applicationOwner.deviceId ||
            localSkills?.service !== service ||
            runtime.composition.healthIssues(['keeco-coding', 'keeco-automation-skills']).length
          )
            throw new Error('skill_application_host_unavailable');
          await database.query('SELECT tenant_id FROM skill_owner_state LIMIT 0');
          if (!active) throw new Error('skill_application_host_unavailable');
          return { service, incarnation };
        }
      });
      const store = runtime.context.appStore;
      localSkills.attachInstalledRuntime({
        resolveInstallation: (principal, id, skillId, installationRevisionId) =>
          store.resolveSkillInstallation(principal, id, skillId, installationRevisionId),
        assertInstallation: (principal, pin) => store.assertSkillInstallation(principal, pin)
      });
    }
    if (secrets)
      localAgents = await openLocalAgents({
        appStore: runtime.context.appStore,
        appStoreCurrent: () => runtime.context.appStore,
        ...(localMcp ? { pluginCatalog: localMcp.catalog } : {}),
        sandbox: sandboxLane,
        app,
        db: database,
        catalog: runtime.context.personalLocalModelCatalog.catalog,
        skills: localSkills,
        sessions: sessions.store,
        workspaceId: config.runtime.workspaceId,
        ...(runtime.context.personalLocalRuns
          ? {
              workflowExecutions: {
                async create(input) {
                  if (!localWorkflows)
                    throw Object.assign(new Error('Workflow execution unavailable'), {
                      code: 'workflow_runtime_unavailable'
                    });
                  return localWorkflows.debugExecutions.create(input);
                }
              }
            }
          : {}),
        actor: resolveActor
      });
    if (localAgents) await localPermissionStorage?.migrateNativeExecutors();
    if (localAgents && secrets) {
      const authoringGovernance = {
        ...(await localModelGovernance(database)),

        goalBudget: createGoalModelBudgetResolver({
          runs: {
            getRun: async (id) => runtime.context.personalLocalRuns?.store.getRun(id) ?? null
          },
          admission: runtime.context.personalLocalSessions.admission,
          goals: runtime.context.personalLocalSessions.store
        })
      };
      const connectedAuthoring = connectedAuthoringModels(connectedModels, authoringGovernance);
      localAuthoring = await openLocalAuthoring({
        creationProofActive: connectionActorActive,
        ...(connectorRuns
          ? {
              creation: createCreatorNativeProvenanceReader({
                store: connectorRuns.store,
                principalOf: createRunPrincipalReader({
                  store: connectorRuns.store,
                  hostAuthority: 'device',
                  proofActive: connectionActorActive
                })
              })
            }
          : {}),
        additionalTestModels: connectedAuthoring.models,
        sandbox,
        ...(runtime.context.personalLocalRuns
          ? {
              plugins: createAuthoringPluginExecution({
                store: runtime.context.personalLocalRuns.store,
                runs: async () => {
                  const runs = await runtime.context.personalLocalRuns!.agent();
                  if (!runs) throw new Error('authoring_runtime_unavailable');
                  return runs;
                },
                targets: () => [
                  ...(localTools ? [localTools] : []),
                  ...(localConnectorTarget ? [localConnectorTarget] : []),
                  ...(localMcp ? [localMcp.target] : [])
                ],
                principal: localExecutionPrincipal,
                authorize: async (actor) => {
                  const current = await resolveActor();
                  const session = await sessions.store.getSession(actor, actor.sessionId);
                  if (
                    current?.tenantId !== actor.tenantId ||
                    current.userId !== actor.userId ||
                    session?.ownerId !== actor.userId ||
                    session.lifecycle !== 'open'
                  )
                    throw new Error('authoring_unauthorized');
                },
                selections: async (actor) =>
                  (await readLocalCordisCatalog(actor))
                    .flatMap((d) =>
                      d.sessionExecution?.selection ? [d.sessionExecution.selection] : []
                    )
                    .filter((s) => 'installationId' in s),
                compose: composeLocalPluginsLazy,
                approval: {
                  waiver: (input) =>
                    createSqliteSessionApprovalPolicy(
                      database,
                      runtime.context.personalLocalRuns!.store,
                      sessionDocuments!,
                      () => [],
                      localPermissions
                    ).waiver(input)
                }
              }),
              resolvePluginExecution: async (actor, content) => {
                const documents = await readLocalCordisCatalog(actor);
                const plugins: SessionPluginSelection[] = [];
                for (const requested of content.pluginSelections) {
                  const selection = documents
                    .map((d) => d.sessionExecution?.selection)
                    .find(
                      (s) =>
                        s &&
                        'installationId' in s &&
                        s.installationId === requested.installationHandle
                    );
                  if (!selection || !('installationId' in selection))
                    throw new Error('authoring_plugin_unavailable');
                  const operations = requested.operations.map(
                    (op) => `${requested.componentKey}#${op}`
                  );
                  if (operations.some((op) => !selection.operations.includes(op)))
                    throw new Error('authoring_plugin_operation_unavailable');
                  const previous = plugins.find(
                    (p) => 'installationId' in p && p.installationId === selection.installationId
                  );
                  if (previous)
                    previous.operations = [...new Set([...previous.operations, ...operations])];
                  else plugins.push({ ...selection, operations, versionPolicy: 'pinned' });
                }
                const composed = await composeLocalPluginsLazy(
                  await localExecutionPrincipal(actor),
                  plugins
                );
                return {
                  ...content.authoringExecution,
                  plugins,
                  tools: [
                    ...new Set([
                      ...(content.authoringExecution?.tools ?? []),
                      ...composed.tools.map((t) => t.capability)
                    ])
                  ],
                  maxToolCalls: content.authoringExecution?.maxToolCalls ?? 24
                };
              }
            }
          : {}),
        ownerId: async (actor) => {
          const id = await catalogAccounts.resolveOwnerId(actor.tenantId, actor.userId);
          if (!id) throw new Error('authoring_owner_required');
          return id;
        },
        ...(config.projects?.sandboxImage ? { sandboxImage: config.projects.sandboxImage } : {}),
        ...(config.computerUse?.driverSocket
          ? {
              computerDriver: {
                driverBinary: config.computerUse.driverBinary,
                driverSocket: config.computerUse.driverSocket,
                driverSha256: config.computerUse.driverSha256,
                driverVersion: config.computerUse.driverVersion
              }
            }
          : {}),
        app,
        db: database,
        artifacts,
        root: layout.root,
        catalog: runtime.context.personalLocalModelCatalog.catalog,
        sessions: sessions.store,
        skills: localSkills,
        agents: localAgents,
        actor: resolveActor,
        modelCall: connectedAuthoring.wrap(
          createGovernedAdHocModelCall({
            ...authoringGovernance,
            store: runtime.context.personalLocalModelCatalog.catalog,
            policy: new PersonalLocalModelAccessPolicy(
              runtime.context.personalLocalModelCatalog.catalog,
              async (principal) => [principal]
            ),
            credentials: new ProviderCredentialResolver(await secrets.box()),
            ...(delegationBilling.billing ? { wrap: delegationBilling.billing.wrap } : {})
          })
        )
      });
    }
    const automationCreatorFiber = runtime.context.plugin(
      createAutomationCreatorPlugin({ port: () => localAutomation?.tools ?? null })
    );
    await automationCreatorFiber;
    app.addHook('onClose', () => automationCreatorFiber.dispose());
    app.addHook('onClose', async () => releaseDataCatalog?.());
    mountLocalInteraction(
      app,
      localBuiltins,
      config.runtime.workspaceId,
      async (token) => owners.resolve(token),
      config.identity.cookieName,
      async (principal, sessionId) => {
        if (!('ownerId' in principal))
          throw new ClientPortError('resource_use_forbidden', '需要本机会话身份。');
        const current = await owners.current();
        if (
          !current ||
          current.ownerId !== principal.ownerId ||
          current.userId !== principal.userId ||
          current.tenantId !== principal.tenantId
        )
          throw new ClientPortError('resource_use_forbidden', '本机身份已失效。');
        const scope = { tenantId: principal.tenantId };
        const session = await sessions.store.getSession(scope, sessionId);
        const role = effectiveRole(
          await sessions.store.listMemberships(scope, sessionId),
          'human',
          principal.userId
        );
        if (
          !session ||
          session.lifecycle !== 'open' ||
          !role ||
          !['owner', 'editor'].includes(role)
        )
          throw new ClientPortError('resource_use_forbidden', '当前会话不可编辑。');
      }
    );
    registerProjectRoutes(
      app,
      {
        projects,
        ...(nativeCatalogLinks ? { nativeSources: nativeCatalogLinks } : {}),
        ...(sessionApplicationGuard ? { sessionApplication: sessionApplicationGuard } : {}),
        ...(projectApplicationGuard ? { projectApplication: projectApplicationGuard } : {}),
        localFolders,
        localCoding: localBuiltins.localCoding,
        files: localBuiltins.files,
        materials: localBuiltins.materials
      },
      undefined,
      async (actor, id, request) => {
        try {
          const validate = async () => {
            const principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
            const owner = await owners.current();
            if (
              !owner ||
              principal?.kind !== 'local-owner' ||
              principal.ownerId !== owner.ownerId ||
              principal.deviceId !== owner.deviceId ||
              principal.scope.tenantId !== actor.tenantId ||
              principal.scope.userId !== actor.userId
            )
              throw new Error('document_project_principal_required');
          };
          return await documentAccess(actor, 'read', validate, () =>
            localBuiltins.documents.readDocument(actor, id, 0)
          );
        } catch (error) {
          if (error instanceof Error && 'code' in error && error.code === 'document_not_found')
            return null;
          throw error;
        }
      }
    );
    const management = new WorkManagement({
      documentAccess,
      documents: localBuiltins.documents,
      permissions: localPermissions,
      services: {
        projects,
        materials: localBuiltins.materials,
        sessions: sessions.store,
        questions: sessions.delegations,
        admission: sessions.admission,
        reader: new SqliteWorkManagementReader(database)
      },
      reconcileMessages: async (scope, sessionId) => {
        await sessionMessages?.reconcile(scope, sessionId);
      }
    });
    const managementTools = ['project', 'session'].flatMap((domain) =>
      workManagementToolsFor(domain as 'project' | 'session', () => management)
    );
    // Only the desktop host composition may mount external execution. A cloud
    // backend or a renderer capability flag cannot activate this plugin.
    const externalAgentPath =
      options.hostKey && secrets
        ? [
            dirname(process.execPath),
            '/usr/local/bin',
            '/opt/homebrew/bin',
            '/usr/bin',
            '/bin',
            '/usr/sbin',
            '/sbin',
            join(userInfo().homedir, '.local', 'bin'),
            join(userInfo().homedir, '.npm-global', 'bin')
          ].join(delimiter)
        : '';
    const externalTools: import('@keeco/plugins/builtin').BuiltinToolContribution[] = [];
    if (options.hostKey && secrets) {
      externalDiscovery = new DesktopExternalAgentDiscovery(
        config.personal?.externalAgents ?? {},
        layout.root,
        externalAgentPath
      );
      const discovery = externalDiscovery;
      await discovery.scan();
      const setup = new DesktopExternalAgentSetup(database, discovery, externalAgentPath, secrets);
      await setup.initialize();
      externalSetup = setup;
      app.addHook('onClose', () => setup.close());
      registerExternalAgentRoutes(
        app,
        discovery,
        localPermissions,
        setup,
        nativeLibrary,
        nativeCatalogLinks
      );
      const projectGrants = new ExternalProjectGrants(database, layout.root);
      await projectGrants.initialize();
      if (options.hostKey.chooseProjectDirectory)
        registerExternalProjectRoutes(
          app,
          projectGrants,
          () => options.hostKey!.chooseProjectDirectory!(),
          nativeCatalogLinks,
          async (actor, projectId) => {
            if (!(await projects.get(actor, projectId)).localFolder)
              throw new Error('project_folder_unavailable');
            return runtime.context.localProjectFolders.access(actor, projectId);
          }
        );
      const fallback = (provider: string) => ({
        executable: join(layout.root, 'external-agents', 'not-installed', provider),
        home: join(layout.root, 'external-agents', provider, 'profile'),
        workspaceRoot: join(layout.root, 'external-agents', provider, 'workspaces'),
        writable: false,
        timeoutMs: 180_000
      });
      // Open once: recovery belongs to host startup, not each plugin mount.
      const store = await openExternalAgentStore(database);
      externalStore = store;
      const permissions = localPermissions;
      const authority: import('@keeco/plugins/builtin/external-agents').ExternalAgentAuthority = {
        memory: createExternalMemoryBroker({
          database,
          runs: runs.store,
          memory: () => (runtime.context.get('memory') ? (localMemory?.provider ?? null) : null)
        }),
        async present(run, activity) {
          await projectExternalActivity(sessions.store, { tenantId: run.tenantId }, activity, run);
        },
        async modelAccess(run, identifier) {
          const catalog = catalogServices.get()?.catalog;
          if (!catalog || !secrets || !run.input.principal)
            throw new Error('external_agent_model_authority_required');
          const principal = { tenantId: run.tenantId, userId: run.input.principal.subject.id };
          const policy = new PersonalLocalModelAccessPolicy(catalog, async (actor) => [actor]);
          const binding = await resolveNativeBinding(catalog, policy, principal, identifier);
          const protocol = binding.route.protocol;
          if (protocol !== 'anthropic.messages' && protocol !== 'openai.chat')
            throw new Error('external_agent_model_protocol_unsupported');
          const invoke = await localDataGateway(
            database,
            catalog,
            new ProviderCredentialResolver(await secrets.box())
          );
          return {
            identifier,
            protocol,
            contextLength: binding.model.contextLength ?? 128_000,
            maxOutputTokens: binding.model.maxOutputTokens ?? 8192,
            async call(request) {
              await validateNativeBinding(catalog, policy, principal, binding);
              return invoke({
                ...principal,
                modelIdentifier: identifier,
                request: {
                  ...request,
                  validateInput: async (signal) => {
                    await request.validateInput?.(signal);
                    await validateNativeBinding(catalog, policy, principal, binding);
                  }
                }
              });
            }
          };
        },
        approveFile: createExternalFileApproval(database, runs.store),
        async nativeSession(run, provider, project) {
          const sessionId = run.input.sessionContext?.sessionId;
          if (!sessionId || !run.input.principal) return undefined;
          const actor = { tenantId: run.tenantId, userId: run.input.principal.subject.id };
          const source = (await nativeCatalogLinks?.sources(actor, 'session', [sessionId]))?.[
            sessionId
          ];
          if (!source) return undefined;
          if (
            !source.resumeSupported ||
            source.provider !== provider ||
            !source.sessionRef ||
            !project ||
            source.projectPath !== project.path
          )
            throw new Error('native_session_authorization_required');
          // Refresh provenance before dispatch. A changed/missing native cwd cannot reuse the grant.
          const current = (await nativeLibrary!.read(source.provider)).sessions.find(
            (entry) => entry.externalRef === source.sessionRef
          );
          if (!current || current.projectPath !== project.path)
            throw new Error('native_session_project_changed');
          await project.validate();
          // Capture the native prefix before dispatch even when the user sends
          // directly without first opening the transcript in the UI.
          if (
            ['workbuddy', 'deepseek-harness', 'hermes-agent', 'openclaw', 'cursor'].includes(
              provider
            )
          ) {
            await nativeCatalogLinks!.freezeHistory(actor, sessionId);
          }
          return source.sessionRef;
        },
        async projectAccess(run, provider) {
          const id = run.input.sessionContext?.externalProjectGrantId;
          if (!id) {
            if (run.input.principal && run.input.sessionContext?.sessionId) {
              const actor = { tenantId: run.tenantId, userId: run.input.principal.subject.id };
              const sessionId = run.input.sessionContext.sessionId;
              const parent = (await projects.sessionProjects(actor, [sessionId]))[sessionId];
              if (parent && (await projects.get(actor, parent)).localFolder)
                throw new Error('project_grant_required');
            }
            return undefined;
          }
          if (!run.input.principal || !run.input.sessionContext?.sessionId)
            throw new Error('project_grant_identity_required');
          const accountId = (await permissions.identity(permissionSource(run.input.principal)))
            .subjectId;
          const access = await projectGrants.resolve(
            accountId,
            provider,
            id,
            run.input.sessionContext.sessionId
          );
          const actor = { tenantId: run.tenantId, userId: run.input.principal.subject.id };
          const parents = await projects.sessionProjects(actor, [
            run.input.sessionContext.sessionId
          ]);
          const parent = parents[run.input.sessionContext.sessionId];
          const source = parent
            ? (await nativeCatalogLinks?.sources(actor, 'project', [parent]))?.[parent]
            : undefined;
          const parentProject = parent ? await projects.get(actor, parent) : undefined;
          if (parentProject?.localFolder) {
            const folder = await runtime.context.localProjectFolders!.access(actor, parent!);
            if (folder.path !== access.path) throw new Error('project_grant_path_mismatch');
            return {
              ...access,
              validate: async () => {
                await access.validate();
                await folder.validate();
              }
            };
          }
          if (parentProject?.folderRevision) throw new Error('project_folder_unlinked');
          if (source?.projectPath && source.projectPath !== access.path)
            throw new Error('native_project_grant_path_mismatch');
          return access;
        },
        async authorize(run, capability, args, callId) {
          await permissions.assertCall(run, capability, args, callId);
          if (!run.input.principal) throw new Error('external_agent_principal_required');
          return (await permissions.identity(permissionSource(run.input.principal))).subjectId;
        }
      };
      const shared = {
        environment: { PATH: externalAgentPath, HOME: layout.root },
        store,
        runs: runs.store,
        authority
      };
      const plugins = [
        ...(
          ['zcode', 'workbuddy', 'deepseek-harness', 'openclaw', 'hermes-agent', 'cursor'] as const
        ).map((provider) =>
          createDesktopAgentCordisPlugin({
            ...shared,
            config: {
              ...fallback(provider),
              provider,
              entrypoint: '/not-installed',
              resourceRoot: '/not-installed',
              egressHosts: []
            },
            resolveConfig: async (accountId) => {
              await discovery.require(provider);
              const configured = await setup.configuration(accountId, provider);
              if (!('entrypoint' in configured) || !('resourceRoot' in configured))
                throw new Error('external_agent_runtime_required');
              return {
                ...configured,
                provider,
                entrypoint: String(configured.entrypoint),
                resourceRoot: String(configured.resourceRoot),
                egressHosts: configured.egressHosts ?? []
              };
            }
          })
        ),
        createCodexCordisPlugin({
          ...shared,
          config: config.personal?.externalAgents?.codex ?? fallback('codex'),
          resolveConfig: async (accountId) => {
            await discovery.require('codex');
            return setup.configuration(accountId, 'codex');
          }
        }),
        createClaudeCordisPlugin({
          ...shared,
          config: config.personal?.externalAgents?.claudeCode ?? fallback('claude-code'),
          resolveConfig: async (accountId) => {
            await discovery.require('claude-code');
            return setup.configuration(accountId, 'claude-code');
          }
        }),
        createOpenCodeCordisPlugin({
          ...shared,
          config: config.personal?.externalAgents?.opencode ?? {
            ...fallback('opencode'),
            egressHosts: []
          },
          resolveConfig: async (accountId) => {
            await discovery.require('opencode');
            return setup.configuration(accountId, 'opencode') as Promise<
              import('@keeco/plugins/builtin/external-agents').OpenCodeConnectionConfig
            >;
          }
        })
      ];
      for (const plugin of plugins) {
        const fiber = runtime.context.plugin(plugin);
        await fiber;
        app.addHook('onClose', () => fiber.dispose());
      }
      externalTools.push(
        ...runtime.context.codexConnection.tools,
        ...runtime.context.claudeConnection.tools,
        ...runtime.context.openCodeConnection.tools,
        ...runtime.context.zcodeConnection.tools,
        ...runtime.context.workbuddyConnection.tools,
        ...runtime.context.deepseekHarnessConnection.tools,
        ...runtime.context.openClawConnection.tools,
        ...runtime.context.hermesAgentConnection.tools,
        ...runtime.context.cursorConnection.tools
      );
    }
    externalApplicationTools = externalTools;
    const modelOperations = secrets
      ? await localDataGateway(
          database,
          runtime.context.personalLocalModelCatalog.catalog,
          new ProviderCredentialResolver(await secrets.box())
        )
      : null;
    localTools = new NativeAgentTools({
      store: runs.store,
      withBindingCommitGuard: withLocalBindingCommitGuard,
      permissions: localPermissions,
      coreToolIds: [
        'agent.capabilities',
        'agent.plan',
        'agent.finish',
        'agent.result',
        'session.prompt',
        'session.question',
        'session.targets',
        'session.delegation.events',
        'session.delegation.respond',
        'session.delegation.cancel',
        'session.delegate',
        'session.continue.remote',
        'session.delegations',
        'session.surface.publish',
        'genui.catalog',
        'genui.publish',
        'session.resource.read',
        'session.resource.link',
        'session.title',
        'session.attachment.read',
        'session.meeting.read',
        'session.meeting.next',
        'session.meeting.update',
        'skill.read',
        'skill-hub.search',
        'skill-hub.request_install',
        'memory.read',
        'memory.write',
        'session.evidence.read',
        'session.model.media',
        'session.model.embed'
      ],
      memory: () => (runtime.context.get('memory') ? localMemory!.provider : null),
      memoryCommands: () => (runtime.context.get('memory') ? localMemory!.provider : null),
      instructions: () => localBindingAuthority ?? null,
      skillHub: async (run) => {
        const actor = await resolveActor();
        if (
          !localSkills ||
          !actor ||
          run.tenantId !== actor.tenantId ||
          run.input.principal?.subject.kind !== 'user' ||
          run.input.principal.subject.id !== actor.userId
        )
          return null;
        return {
          client: localSkills.hubClient,
          acquisitions: localSkills.hub,
          target: localSkills.target
        };
      },
      session: () =>
        localSessionCapabilities
          ? {
              ...localSessionCapabilities,
              h2h: companion,
              remoteDelegation: {
                continuation: async (run, input) => {
                  if (!peerDelegation) throw new Error('run_continuation_unavailable');
                  return new LocalRunContinuation({
                    runs: runs.store,
                    agent: () => runs.agent(),
                    peer: runtime.context.peerConnections.service,
                    sessions: sessions.store,
                    context: sessionContext,
                    tasks: peerDelegation,
                    actor: resolveActor,
                    convergeStop: async (id) => {
                      await bridge?.orchestrator.cancelBridgedRun(id);
                    },
                    attachmentMetadata: (actor, id) => sessionAttachments.metadata(actor, id),
                    refresh: async (tenantId, sessionId) => {
                      await sessionMessages?.reconcile({ tenantId }, sessionId);
                      await new SessionItemProjection({ store: sessions.store }).advance(
                        { tenantId },
                        sessionId
                      );
                    }
                  }).prepare(run, input);
                },
                identifier: async (run, key) => {
                  if (!delegationCommands || !run.input.sessionContext)
                    throw new Error('remote_delegation_unavailable');
                  return delegationCommands.resolve(
                    run.tenantId,
                    run.input.sessionContext.sessionId,
                    key
                  );
                },
                targets: async (run) => {
                  const actor = await resolveActor();
                  if (
                    !actor?.ownerId ||
                    run.tenantId !== actor.tenantId ||
                    run.input.principal?.subject.id !== actor.userId
                  )
                    throw new Error('peer_task_source_identity_invalid');
                  return peerDelegation?.targets(actor.ownerId) ?? [];
                },
                prepare: async (run, target, key, materials) => {
                  if (!peerDelegation) throw new Error('peer_task_unavailable');
                  return peerDelegation.prepareSource(run, target, key, materials);
                },
                exchange: async (run, id, action, input) => {
                  const sessionId = run.input.sessionContext?.sessionId;
                  if (!sessionId || !peerDelegation || !delegationOutbox)
                    throw new Error('remote_delegation_unavailable');
                  const record = await sessions.delegations.getDelegation(
                    { tenantId: run.tenantId },
                    sessionId,
                    id
                  );
                  if (
                    !record ||
                    record.createdByType !== 'human' ||
                    record.createdById !== run.input.principal?.subject.id ||
                    !record.executionScope
                  )
                    throw new Error('delegation_not_owned');
                  const order = await delegationOutbox.getOrder(run.tenantId, `delegation:${id}`);
                  if (!order || order.sessionId !== sessionId)
                    throw new Error('delegation_not_owned');
                  return peerDelegation.source(run.tenantId, record.executionScope, action, {
                    ...input,
                    protocolVersion: 1,
                    orderKey: order.orderKey
                  });
                },
                deadline: async (run, target) => {
                  const deadline =
                    run.budget.runDeadlineMs === null
                      ? null
                      : run.createdAt.getTime() + run.budget.runDeadlineMs;
                  if (!/^device:[a-f0-9-]{36}:[a-f0-9-]{36}$/.test(target)) {
                    if (deadline === null) throw new Error('remote_delegation_deadline_required');
                    return deadline;
                  }
                  const actor = await resolveActor();
                  const available = actor?.ownerId
                    ? await peerDelegation?.targets(actor.ownerId)
                    : [];
                  const selected = available?.find(
                    (item) => item.target === target && 'execution' in item
                  );
                  if (!selected || !('execution' in selected) || !selected.execution)
                    throw new Error('peer_task_target_unavailable');
                  return Math.min(
                    deadline ?? Infinity,
                    Date.now() +
                      selected.execution.runDeadlineMs -
                      Math.min(1000, selected.execution.runDeadlineMs / 10),
                    Date.parse(selected.expiresAt!)
                  );
                },
                reconcile: async (run) => {
                  const resolved = await delegationInitiator?.();
                  if (resolved && resolved.tenantId === run.tenantId && run.input.sessionContext)
                    await resolved.initiator.reconcile(
                      { tenantId: run.tenantId },
                      run.input.sessionContext.sessionId,
                      20
                    );
                },
                cancel: async (run, id) => {
                  const sessionId = run.input.sessionContext?.sessionId;
                  if (!sessionId) throw new Error('session_tool_context_required');
                  const record = await sessions.delegations.getDelegation(
                    { tenantId: run.tenantId },
                    sessionId,
                    id
                  );
                  if (
                    !record ||
                    record.createdByType !== 'human' ||
                    record.createdById !== run.input.principal?.subject.id ||
                    !record.executionScope
                  )
                    throw new Error('delegation_not_owned');
                  const resolved = await delegationInitiator?.();
                  if (!resolved || resolved.tenantId !== run.tenantId)
                    throw new Error('remote_delegation_unavailable');
                  return resolved.initiator.cancel({ tenantId: run.tenantId }, sessionId, id);
                }
              },
              meetingTask: createSessionMeetingTaskTools(
                localPermissions!,
                () => runtime.context.meeting,
                async (run, input, native) => {
                  if (!localApplicationInvocation) throw new Error('meeting_authority_required');
                  return (
                    await localApplicationInvocation.invocation(
                      run,
                      'session.meeting.update',
                      input,
                      native
                    )
                  ).invocation;
                }
              ),
              meetingEvidence: createSessionMeetingEvidenceReader(
                localPermissions!,
                (actor, sessionId, query) =>
                  runtime.context.meeting.evidence(actor, sessionId, query)
              ),
              titles: sessionTitles,
              ...(modelOperations
                ? {
                    media: async (run, input, signal, dispatch) => {
                      const native = dispatch?.native;
                      const validate = async () => {
                        const live = await runs.store.getRun(run.id);
                        const observed =
                          native && (await runs.store.readNativeToolDispatch(native));
                        if (
                          !native ||
                          native.runId !== run.id ||
                          native.callId !== `tool:${dispatch?.callId}` ||
                          !live?.binding ||
                          live.status !== 'running' ||
                          live.barrier.active ||
                          live.binding.closureDigest !== run.binding?.closureDigest ||
                          live.leaseGeneration !== run.leaseGeneration ||
                          !observed ||
                          observed.capabilityId !== 'session.model.media' ||
                          executionValueDigest(observed.arguments) !==
                            executionValueDigest(input) ||
                          (live.input.sessionContext &&
                            !(await runs.store.revalidateSessionRun(live.id))?.ok)
                        )
                          throw new Error('file_media_dispatch_invalid');
                      };
                      return createSessionMediaOperations(
                        modelOperations,
                        sessionAttachments,
                        async () => {
                          await validate();
                          if (input.files?.length)
                            await fileInput(
                              { tenantId: run.tenantId, userId: run.input.principal!.subject.id },
                              async () => undefined,
                              validate
                            );
                        }
                      )(run, input, signal);
                    },
                    embeddings: async (run, modelIdentifier, request) => {
                      const principal = run.input.principal;
                      if (!principal || principal.subject.kind !== 'user')
                        throw new Error('embedding_user_required');
                      return createEmbeddingClient(modelOperations, {
                        tenantId: principal.tenantId,
                        userId: principal.subject.id,
                        ...(principal.accountAuthentication
                          ? { accountAuthentication: principal.accountAuthentication }
                          : {}),
                        modelIdentifier
                      }).embed(request);
                    }
                  }
                : {}),
              ...(localSessionEvidence ? { evidence: localSessionEvidence } : {}),
              ...(sessionDocuments
                ? {
                    officeRunEvidence: officeRunEvidenceAuthorizer(
                      null,
                      sessionDocuments,
                      runs.store,
                      officeEvidenceAuthorizer(
                        null,
                        sessionDocuments,
                        createSqliteSessionOfficeAuthorizer(database),
                        documentAccess,
                        runs.store,
                        sessionAttachments.metadata,
                        localDocuments.readCatalogHistory
                      )
                    )
                  }
                : {}),
              attachments: createLocalFileSessionAttachmentReader({
                documentAccess,
                invocation: () => localApplicationInvocation,
                admission: () => localFileAdmission,
                attachments: sessionAttachments,
                office: runtime.context.office
              })
            }
          : null,
      contributions: [
        ...agendaTools(
          () => runtime.context.meetingAgenda,
          async (run, capability, input, _callId, native) => {
            if (!localApplicationInvocation) throw new Error('agenda_authority_required');
            return localApplicationInvocation.invocation(run, capability, input, native);
          }
        ),
        ...notificationTools(
          () => runtime.context.notifications,
          async (run, capability, input, native) => {
            if (!localApplicationInvocation) throw new Error('notifications_authority_required');
            const access = await localApplicationInvocation.invocation(
              run,
              capability,
              input,
              native
            );
            const owner = await owners.current();
            if (!owner || owner.ownerId !== access.ownerId)
              throw new Error('notifications_owner_required');
            return { ...access, tenantId: owner.tenantId, userId: owner.userId };
          }
        ),
        ...personalTodoTools(
          () => runtime.context.personalTodos,
          async (run, capability, input, native) => {
            if (!localApplicationInvocation) throw new Error('todos_authority_required');
            return localApplicationInvocation.invocation(run, capability, input, native);
          }
        ),
        ...personalContactTools(
          () => runtime.context.personalContacts,
          async (run, capability, input, native) => {
            if (!localApplicationInvocation) throw new Error('directory_authority_required');
            return localApplicationInvocation.invocation(run, capability, input, native);
          }
        ),
        ...managementTools,
        ...(localAuthoring?.tools ?? []),
        ...automationCreatorNativeTools(() => runtime.context.automationCreator ?? null),
        ...externalTools,
        ...localBuiltins.tools,
        ...(runtime.context.peerFiles?.tools ?? []),
        ...(runtime.context.peerSync?.tools ?? []),
        ...(runtime.context.peerHandoff?.tools ?? []),
        ...officeBuiltinTools(runtime.context.office, async (run, capability, input, native) => {
          if (!localApplicationInvocation) throw new Error('documents_authority_required');
          return (await localApplicationInvocation.invocation(run, capability, input, native))
            .invocation;
        }),
        ...whiteboardTools(
          () => runtime.context.whiteboard,
          async (run, capability, input, _callId, native) => {
            if (!localApplicationInvocation) throw new Error('whiteboard_authority_required');
            return localApplicationInvocation.invocation(run, capability, input, native);
          }
        ),
        localSessionOfficeTool(
          database,
          localDocuments.invoke,
          async (run, capability, input, native) => {
            if (!localApplicationInvocation) throw new Error('documents_authority_required');
            return (await localApplicationInvocation.invocation(run, capability, input, native))
              .invocation;
          }
        ),
        ...fileBuiltinTools(
          () => runtime.context.personalFiles,
          async (run, capability, input, native) => {
            if (!localApplicationInvocation) throw new Error('files_authority_required');
            const access = await localApplicationInvocation.invocation(
                run,
                capability,
                input,
                native
              ),
              owner = await owners.current();
            if (!owner || owner.ownerId !== access.ownerId) throw new Error('files_owner_required');
            return { ...access, tenantId: owner.tenantId, userId: owner.userId };
          }
        )
      ]
    });
    await localTools.mountOwners(runtime.context);
    localTools.registerCapabilities({
      register: (definitions) => runtime.harness.registerCapabilityTools(definitions),
      runFor: async (input) => {
        input.signal.throwIfAborted();
        if (!input.runtimeSessionId) throw new Error('native_run_context_required');
        const mapping = (
          await database.query(
            'SELECT run_id FROM agent_session_mappings WHERE runtime_session_id=?',
            [input.runtimeSessionId]
          )
        ).rows[0];
        const run = mapping ? await runs.store.getRun(String(mapping.run_id)) : null;
        if (!run?.binding || run.status !== 'running')
          throw new Error('native_run_context_required');
        if (run.input.sessionContext && !(await runs.store.revalidateSessionRun?.(run.id))?.ok)
          throw new Error('session_authorization_revoked');
        return run;
      }
    });
    registerCapabilityPermissionRoutes(app, localPermissions, async () => false);
    const applicationHostFor = (itemId: string) =>
      new Map([
        [projectsMapping.item.id, runtime.context.appStore.projectsHost],
        [directoryMapping.item.id, runtime.context.appStore.directoryHost],
        [sessionsMapping.item.id, runtime.context.appStore.sessionsHost],
        [whiteboardMapping.item.id, runtime.context.appStore.whiteboardHost],
        [meetingMapping.item.id, runtime.context.appStore.meetingHost],
        [applicationMapping.item.id, runtime.context.appStore.agendaHost]
      ]).get(itemId);
    registerApplicationPermissionRoutes(
      app,
      localPermissions,
      async (ownerId, itemId) => {
        const host = applicationHostFor(itemId);
        if (!host) throw new Error('application_host_unavailable');
        await host.recover({ kind: 'local-owner', id: ownerId }, itemId);
      },
      {
        plan: async (ownerId, itemId, versionId, expectedRevision) => {
          const host = applicationHostFor(itemId);
          if (!host)
            throw Object.assign(new Error('application_update_unavailable'), { statusCode: 403 });
          return host.planUpdate(
            { kind: 'local-owner', id: ownerId },
            itemId,
            versionId,
            expectedRevision
          );
        },
        commit: async (ownerId, itemId, planId, key) => {
          const host = applicationHostFor(itemId);
          if (!host)
            throw Object.assign(new Error('application_update_unavailable'), { statusCode: 403 });
          return host.commitUpdate({ kind: 'local-owner', id: ownerId }, itemId, planId, key);
        }
      }
    );
    app.addHook('onClose', async () => {
      await localTools?.close();
      await localDocuments.close();
      await localBuiltins.close();
    });
  }
  if (!runtime.context.personalLocalRuns) registerProjectRoutes(app, { projects, localFolders });
  const readLocalCordisCatalog = async (actor: { tenantId: string; userId: string }) => {
    const owner = await resolveActor();
    if (!owner || owner.tenantId !== actor.tenantId || owner.userId !== actor.userId)
      throw new Error('local_plugin_actor_mismatch');
    if (localData)
      await commandPlugins.list({
        tenantId: actor.tenantId,
        subjectId: actor.userId,
        subjectKind: 'user'
      });
    const documents = bundledPluginCatalog(runtime.composition.snapshot()).map((document) => ({
      ...document,
      context: { ...document.context, kind: 'public' as const }
    }));
    const capabilities = documents
      .flatMap((document) => document.sessionModule?.capabilities ?? [])
      .flatMap((id) => {
        const capability = localTools?.describeCapability(id);
        return capability ? [capability] : [];
      });
    return [
      ...withSessionExecutions(documents, [], capabilities),
      ...(localData
        ? await localData.catalog({
            tenantId: actor.tenantId,
            subjectId: actor.userId,
            subjectKind: 'user'
          })
        : []),
      ...(localMcp?.session ? await localMcp.session.catalog(actor) : [])
    ];
  };
  if (localMcp) await localMcp.mount(readLocalCordisCatalog);
  async function composeLocalPluginsLazy(
    principal: Parameters<typeof resolveSessionPluginComposition>[2],
    selections: readonly SessionPluginSelection[]
  ) {
    return composeLocalPlugins(principal, selections);
  }
  const composeLocalPlugins = async (
    principal: Parameters<typeof resolveSessionPluginComposition>[2],
    selections: readonly SessionPluginSelection[]
  ) => {
    const dataSelections = selections.filter(isDataSelection);
    if (dataSelections.length > 1) throw new Error('Duplicate data plugin selection');
    const result = await resolveSessionPluginComposition(
      null,
      [
        ...(localTools ? [localTools] : []),
        ...(localConnectorTarget ? [localConnectorTarget] : []),
        ...(localMcp ? [localMcp.target] : [])
      ],
      principal,
      selections.filter((s) => !isDataSelection(s)),
      readLocalCordisCatalog,
      runtime.composition,
      localMcp?.session
    );
    for (const selection of dataSelections) {
      if (!localData) throw new Error('Data plugin unavailable');
      const data = await localData.compose(principal, selection);
      result.tools.push(...data.tools);
      result.composition.push(...data.composition);
    }
    return result;
  };
  registerSessionPluginRoutes(app, {
    catalog: null,
    cordis: readLocalCordisCatalog,
    workspaceId: config.runtime.workspaceId,
    resolveActor: (request) => request.localActor,
    compose: async (actor, selections) => {
      const result = await composeLocalPlugins(await localExecutionPrincipal(actor), selections);
      return {
        entries: result.composition.map((row) => ({
          ...row.entry,
          inject: row.inject,
          provide: row.provide
        }))
      };
    }
  });
  let bridge:
    | {
        readonly orchestrator: AgentRunOrchestrator;
        readonly router: PersonalLocalBridgedRunRouter;
        readonly previewHub: SessionPreviewHub;
      }
    | undefined;
  if (options.admissionRuns === true && runtime.context.personalLocalRuns) {
    const runs = runtime.context.personalLocalRuns;
    const sqliteRunLedger = localFolderRunLedger ?? new SqliteRunLedgerPort(database);
    const validateNativeFileModelInputs = createLocalFileModelInputValidator({
      metadataMany: fileMetadataMany,
      session: guardSessionModelInputs,
      nativeToolSources: async (run, messages, signal) => {
        if (!localData) throw new Error('data_application_authority_required');
        await localData.validateModelSources(run, messages, signal);
      },
      nativeLedger: () => sqliteRunLedger,
      store: () => runtime.context.personalLocalRuns?.store,
      owner: requireFileOwner,
      getInput: (run, id) =>
        sessions.admission.getInput(
          { tenantId: run.tenantId },
          run.input.sessionContext!.sessionId,
          id
        ),
      input: (actor, validate, action) => fileInput(actor, action, validate),
      document: documentAccess,
      meeting: validateMeetingModelContext,
      attachments: (actor, ids, action) =>
        whiteboardMaterial.readMany(actor, ids, () => meetingAudio.readMany(actor, ids, action)),
      metadata: (actor, id) => sessionAttachments.metadata(actor, id),
      materialOrder: async (run) => {
        if (
          !peerDelegation &&
          (run.input.materialProvenance ||
            run.input.materialParts?.length ||
            run.idempotencyKey.startsWith('peer:'))
        )
          throw new Error('peer_task_binding_missing');
        return (await peerDelegation?.materialOrder(run)) ?? null;
      }
    });
    const humanDecisions = new SqliteHumanDecisions(database, runs.store);
    await humanDecisions.initialize();
    runtime.harness.registerDecisionProvider(humanDecisions.provider);
    if (secrets !== null) {
      // The process capability registry supplies the Cordis-owned builtins.
      // Session persistence and the model gateway share the same local owner.
      await runtime.harness.mount({
        role: 'api',
        ownerId: 'local',
        publicationId: runtime.compositionRevisionId,
        entries: [],
        moduleResolver: new ModuleResolver({ mode: 'release' })
      });
    }
    const governedProviders = new Set<string>();
    const invocation = catalogInvocationResolver({
      nativeModelDispatch: true,
      ledger: sqliteRunLedger,
      runs: {
        loadRunBinding: async (id) => {
          const run = await runs.store.getRun(id);
          return run
            ? { tenantId: run.tenantId, workspaceId: run.workspaceId, binding: run.binding }
            : null;
        }
      }
    });
    // ONE route-application path for the desktop host: the catalog-change
    // hook AND the lazy first-use resolution both replace the whole governed
    // route set (app.ts B04 parity), so a provider deleted from the catalog
    // has its route retracted rather than left serving. The client is rebuilt
    // per application: a catalog write happens outside the actor's call
    // stack, and per-generate credentials are resolved from the store anyway.
    const applyCatalogRoutes = async (): Promise<void> => {
      const services = catalogServices.get();
      const actor = await actorResolution.resolve();
      if (!services || !actor || !secrets) return;
      const providers = await services.catalog.listProviders(actor.tenantId);
      const client = createPersonalLocalModelClient({
        requireInvocation: true,
        readMedia: async (principal, source, signal, invocation) => {
          await validateNativeFileModelInputs.media(principal, invocation, source, signal);
          const media = await documentModelMediaReader(sessionAttachments)(
            principal,
            source,
            signal
          );
          await validateNativeFileModelInputs.media(principal, invocation, source, signal);
          return media;
        },
        validateInput: validateNativeFileModelInputs,
        writeOutput: documentModelOutputWriter(sessionAttachments),
        governance: {
          ...(await localModelGovernance(database)),

          goalBudget: createGoalModelBudgetResolver({
            runs: {
              getRun: async (id) => runtime.context.personalLocalRuns?.store.getRun(id) ?? null
            },
            admission: runtime.context.personalLocalSessions.admission,
            goals: runtime.context.personalLocalSessions.store
          })
        },
        governedClient: createGovernedDispatchModelClient,
        store: services.catalog,
        composeClient: (local, governance) => connectedModels.client(local, governance),
        credentials: new ProviderCredentialResolver(await secrets.box()),
        principal: { tenantId: actor.tenantId, userId: actor.userId },
        ...(delegationBilling.billing ? { wrap: delegationBilling.billing.wrap } : {})
      });
      const connected = await connectedModels.list(actor);
      const registration = catalogRouteRegistration(
        providers,
        client,
        invocation,
        nativeCurrentRunContext(
          {
            getRun: async (id) => {
              const run = await runs.store.getRun(id);
              if (run) await peerDelegation?.assertRun(run.id, run.tenantId);
              return run;
            },
            revalidateSessionRun: (id) => runs.store.revalidateSessionRun!(id),
            withBindingCommitGuard: withLocalBindingCommitGuard
          },
          () => runtime.agentContext,
          createAssemblyModelCapacity({
            store: services.catalog,
            policy: new PersonalLocalModelAccessPolicy(services.catalog, async (principal) => [
              principal
            ])
          })
        )
      );
      const routes = { ...registration.routes };
      for (const { connection, resource, identifier } of connected) {
        const key = `catalog:${connection.id}`;
        routes[key] = {
          name: resource.source.name,
          modelNames: {
            ...routes[key]?.modelNames,
            [identifier]: localizedAssetField(resource, 'name')
          }
        };
      }
      runtime.harness.updateCatalogRoutes({ ...registration, routes });
      governedProviders.clear();
      for (const provider of providers) governedProviders.add(provider.id);
      for (const { connection } of connected) governedProviders.add(connection.id);
    };
    catalogRouteRefresh.refresh = () => {
      void applyCatalogRoutes().catch((error: unknown) => {
        // A failed refresh keeps the previous route set serving (R03.6);
        // the next catalog change retries.
        app.log.warn(
          {
            err:
              error instanceof Error
                ? { name: error.name, message: error.message, stack: error.stack }
                : String(error)
          },
          'personal-local catalog route refresh failed'
        );
      });
    };
    // US06 previews (A04 二十七轮): ONE hub — the publish side is the
    // orchestrator's preview port below; the session read side (A05 desktop
    // lane) consumes this same instance. Single process, so the plain hub
    // suffices (the API lane's Redis-relay subclass is cross-process only).
    const previewHub = new SessionPreviewHub();
    const loadLocalSessionComposition = (binding: Parameters<typeof sessionPluginComposition>[0]) =>
      sessionPluginComposition(
        binding,
        [
          ...(localTools ? [localTools] : []),
          ...(localConnectorTarget ? [localConnectorTarget] : []),
          ...(localData ? [localData.target] : []),
          ...(localMcp ? [localMcp.target] : [])
        ],
        async (input) => {
          input.signal.throwIfAborted();
          if (!input.runtimeSessionId) throw new Error('native_run_context_required');
          const mapping = (
            await database.query(
              'SELECT run_id FROM agent_session_mappings WHERE runtime_session_id=?',
              [input.runtimeSessionId]
            )
          ).rows[0];
          const run = mapping ? await runs.store.getRun(String(mapping.run_id)) : null;
          if (!run?.binding || run.status !== 'running')
            throw new Error('native_run_context_required');
          if (run.input.sessionContext && !(await runs.store.revalidateSessionRun?.(run.id))?.ok)
            throw new Error('session_authorization_revoked');
          return run;
        },
        async (entry) => {
          if (isDataSelection(entry.selection)) {
            if (!localData) throw new Error('Data plugin unavailable');
            // Recheck current admission while loading the sealed release, never the new version.
            await localData.validateBinding(entry, binding.principal);
            return localData.registration(entry, binding);
          }
          const registration = await resolveSealedSessionModule(entry, runtime.composition, null);
          const documents = await readLocalCordisCatalog({
            tenantId: binding.principal.tenantId,
            userId: binding.principal.subject.id
          });
          const current = documents.find(
            (document) => document.sessionModule?.entryId === entry.entry.id
          );
          if (current?.sessionExecution?.version !== entry.version)
            throw new Error('Sealed Cordis module is unavailable');
          return registration;
        },
        withLocalBindingCommitGuard
      );
    localGraphCompositions = new GraphSessionCompositions({
      owner: runtime.context,
      plugins: loadLocalSessionComposition,
      active: async (runId) => {
        const run = await runs.store.getRun(runId);
        return !!run && !['succeeded', 'failed', 'canceled'].includes(run.status);
      }
    });
    app.addHook('onClose', () => localGraphCompositions!.close());
    if (localAgents) {
      localWorkflows = await openLocalWorkflowExecution({
        app,
        db: database,
        platform: localAgents.store,
        installations: localAgents.workflowInstallations,
        models: runtime.context.personalLocalModelCatalog.catalog,
        runs: runs.store,
        sessions: sessions.store,
        admission: sessions.admission,
        workspaceId: config.runtime.workspaceId,
        workerId: newEntityId(),
        sandbox: sandboxLane,
        graph: {
          sandbox,
          pins: localAgents.pins,
          debug: localAgents.debug,
          sessionComposition: localGraphCompositions,
          runs: () => runs.agent()
        },
        currentActor: resolveActor,
        service: () => runs.agent(),
        wake: () => executionPump?.kick()
      });
    }

    const orchestrator = new AgentRunOrchestrator({
      ...(localConnectionPreparation ? { preparation: localConnectionPreparation } : {}),
      maxConcurrentRuns: config.runtime.maxConcurrentAttempts,
      onReleased: () => sessionLoop?.kick(),
      bootstrap: runtime.harness,
      ledger: sqliteRunLedger,
      sessionPlugins: loadLocalSessionComposition,
      completionGuard: async (runId) => {
        const run = await runs.store.getRun(runId);
        const provider = run?.input.sessionContext?.externalAgent;
        if (!provider) return undefined;
        if (!externalStore) return 'external_agent_result_missing';
        const calls = await externalStore.forProvider(provider).forRun(runId);
        return calls.some(
          (call) =>
            call.state === 'completed' && call.sessionId === run.input.sessionContext?.sessionId
        )
          ? undefined
          : 'external_agent_result_unconfirmed';
      },
      committedModel: createSessionModelReceiptProjector(
        sessions.store,
        runs.store,
        sqliteRunLedger
      ),
      decisionSetup: (agent, runId) => humanDecisions.setup(agent, runId),
      decisionIdle: async (agent, runId) => {
        await humanDecisions.sync(agent);
        const run = await runs.store.getRun(runId);
        if (run) await recordSessionDecisions(sessions.store, run, agent);
      },
      ...(localPermissions
        ? {
            approvals: {
              port: new SqliteRunToolApprovalPort(database),
              policy: async (input) => {
                await peerDelegation?.assertRun(input.runId, input.tenantId);
                const decision = await createRunToolApprovalPolicy(
                  runs.store,
                  createSqliteSessionApprovalPolicy(
                    database,
                    runs.store,
                    sessionDocuments!,
                    () => localAuthoring?.sessionOwnedTools() ?? []
                  ),
                  localPermissions
                )(input);
                if (
                  decision.kind === 'allow' &&
                  (await peerDelegation?.requiresApproval(input.runId, input.tenantId))
                )
                  return {
                    kind: 'ask',
                    requiresAuthorization: true,
                    approvalReason: 'mandatory-confirmation',
                    reason: '设备任务授权要求逐次批准此操作。'
                  };
                return decision;
              }
            }
          }
        : {}),
      preview: createPersonalLocalSessionPreviewPort({ hub: previewHub, runs: runs.store })
    });
    const router = createPersonalLocalBridgedRunRouter({
      orchestrator,
      historyContext: nativeSessionHistoryContext(
        runs.store,
        runtime.agentContext,
        10_000,
        undefined,
        secrets && config.runtime.context.strategy === 'auto'
          ? createLocalRunCompaction({
              db: database,
              runs: runs.store,
              catalog: () => catalogServices.get()?.catalog,
              credentials: async () => new ProviderCredentialResolver(await secrets!.box()),
              goalBudget: createGoalModelBudgetResolver({
                runs: runs.store,
                admission: sessions.admission,
                goals: sessions.store
              }),
              ...(delegationBilling.billing ? { wrap: delegationBilling.billing.wrap } : {})
            })
          : undefined
      ),
      instructions: {
        instructionsFor: async (binding, context) => {
          await runs.agent();
          if (!localBindingAuthority)
            return { ok: false, reason: 'missing_service', message: 'Skill authority unavailable' };
          return localBindingAuthority.instructionsFor(binding, context);
        }
      },
      sessions: sessions.store,
      skillMetadata: {
        describe: async (tenantId, ids) =>
          new Map(
            (localSkills ? await localSkills.service.listSkills(tenantId) : [])
              .filter((s) => ids.includes(s.id))
              .map((s) => [
                s.id,
                {
                  ...assetLocalization(s),
                  name: assetLocalization(s).name ?? assetLocalization({ name: s.name }).name ?? '',
                  description:
                    assetLocalization(s).description ??
                    assetLocalization({ description: s.description }).description ??
                    '',
                  enterpriseProvided: false
                }
              ])
          )
      },
      waitingForDecision: (runId) => humanDecisions.waiting(runId),
      ledger: sqliteRunLedger,
      runs: runs.store,
      // F01.5 adoption scan: ONLY the ledger's bridge-recoverable face —
      // listActiveRunIds deliberately hides sealed runs from the legacy loop,
      // which is exactly the set adoption exists to re-find.
      scanRecoverable: (limit) => sqliteRunLedger.scanBridgeRecoverableRunIds({ limit }),
      generation: () => runtime.harness.activeGeneration ?? null,
      agentOptionsOf: async (binding) => {
        const services = catalogServices.get();
        const actor = await actorResolution.resolve();
        if (!services || !actor || !secrets || !binding.model) return null;
        const providerId = binding.model.providerId;
        if (!governedProviders.has(providerId)) {
          // Same whole-set application as the catalog hook — and the same
          // honest answer when the provider has since been deleted: null, so
          // the run stays unrouteable instead of dispatching into no route.
          await applyCatalogRoutes();
          if (!governedProviders.has(providerId)) return null;
        }
        return boundModelToAgentOptions(binding.model, services.catalog, actor.tenantId);
      },
      onRoute: (runId, outcome, note) => {
        const line = `personal-local bridge route ${runId}: ${outcome}${note === undefined ? '' : ` (${note})`}`;
        if (outcome === 'refused') app.log.warn(line);
        else app.log.info(line);
      }
    });
    // F01.5 restart adoption, ONCE at startup: re-loads every durable fact
    // per nominee before any side effect (the scan itself starts nothing).
    // Hosts without a vault still leave nominees unrouted; no legacy fallback.
    registerHumanDecisionRoutes(app, {
      decisions: humanDecisions,
      actorOf: (request) =>
        request.localActor?.ownerId
          ? {
              ownerId: request.localActor.ownerId,
              tenantId: request.localActor.tenantId,
              userId: request.localActor.userId
            }
          : null,
      wake: (runId) => router.route(runId)
    });
    bridge = { orchestrator, router, previewHub };
  }
  const agentHostOwner = await owners.current();
  if (
    bridge &&
    localAgents &&
    localSkills &&
    secrets &&
    runtime.context.personalLocalRuns &&
    agentHostOwner &&
    options.hostProfile !== 'mobile'
  ) {
    const applicationOwner = agentHostOwner;
    const store = runtime.context.appStore;
    const skills = localSkills;
    const agents = localAgents;
    const executor = bridge;
    const runs = runtime.context.personalLocalRuns;
    const incarnation = newEntityId();
    const lifetime = new AbortController();
    const close = () => lifetime.abort();
    app.addHook('onClose', async () => {
      close();
    });
    runtime.context.effect(() => close);
    const lifecycle = {
      get active() {
        return !lifetime.signal.aborted;
      },
      onDispose(callback: () => void) {
        lifetime.signal.addEventListener('abort', callback, { once: true });
        return () => lifetime.signal.removeEventListener('abort', callback);
      }
    };
    store.attachAgentHost({
      owner: { kind: 'local-owner', id: applicationOwner.ownerId },
      target: { kind: 'local-device', host: 'desktop', hostId: applicationOwner.deviceId },
      tenantId: applicationOwner.tenantId,
      async authorize(principal) {
        const actor = await resolveActor();
        return (
          lifecycle.active &&
          !principal.peerAccess &&
          principal.subject.kind === 'user' &&
          !!actor &&
          actor.ownerId === applicationOwner.ownerId &&
          actor.tenantId === principal.tenantId &&
          actor.userId === principal.subject.id &&
          (await connectionActorActive(principal))
        );
      },
      async probe() {
        const owner = await owners.current();
        const entry = runtime.composition
          .snapshot()
          .find((entry) => entry.id === 'personal-local-runs');
        if (
          !lifecycle.active ||
          !owner ||
          owner.ownerId !== applicationOwner.ownerId ||
          owner.deviceId !== applicationOwner.deviceId ||
          runtime.context.appStore !== store ||
          localSkills !== skills ||
          localAgents !== agents ||
          bridge !== executor ||
          runtime.context.personalLocalRuns !== runs ||
          !entry?.active ||
          runtime.composition.healthIssues(['keeco-coding', 'keeco-automation-skills']).length ||
          !(await runs.agent())
        )
          throw new Error('app_store_host_unavailable');
        if (!lifecycle.active) throw new Error('app_store_host_unavailable');
        return { service: skills.service, incarnation };
      },
      withRuntime: (hostLifecycle, task) =>
        database.withLifecycleCommitGuard(lifecycle, () =>
          database.withLifecycleCommitGuard(hostLifecycle, task)
        )
    });
  }
  // The wake seam the delegation execution has carried since A2, now filled:
  // a durable admit (created or duplicate) kicks the legacy pump AND routes
  // through the bridge — the router's verdict decides which loop owns the
  // run; route() itself never throws into the admit path (failures log and
  // converge via the pump passes and the next-start adoption scan).
  submissionWake.wake = (runId: string) => {
    executionPump?.kick();
    if (bridge !== undefined) {
      void bridge.router.route(runId).catch((error: unknown) => {
        app.log.warn(error, `personal-local bridge route after submit failed for ${runId}`);
      });
    }
  };
  // E-CEIL (A02 slice 34): the identity domain is the single authority for
  // the actor's ceiling facts. The port is async while the shared session
  // routes resolve their actor synchronously by contract — so this entry
  // resolves typed facts per request in a preHandler (URL-scoped to the
  // session surface; other mounts are untouched) and hands them over through
  // the provider. A typed refusal — inactive account or tenant, unknown
  // subject — fail-closes the request as 403 with the refusal code, never a
  // silent fallback to the hand-built shape.
  const authorityFacts = new WeakMap<
    object,
    { ok: true; facts: AuthorityCeilingFacts } | { ok: false; code: string; message: string }
  >();
  app.addHook('preHandler', async (request) => {
    const pathname = request.url.split('?')[0] ?? request.url;
    if (
      !/^\/api\/v1\/(sessions(?:\/|$)|session-scenarios(?:\/|$)|session-drafts(?:\/|$)|session-inputs(?:\/|$)|session-submissions(?:\/|$)|session-commands(?:\/|$)|session-aliases(?:\/|$))/.test(
        pathname
      )
    )
      return;
    const actor = request.localActor;
    if (!actor?.ownerId) return; // no actor ⇒ the routes' own 401 answers
    const outcome = await authorityCeilingSource.ceiling({
      subject: { kind: 'local-owner', ownerId: actor.ownerId },
      workspaceId: config.runtime.workspaceId
    });
    authorityFacts.set(
      request,
      outcome.ok
        ? { ok: true, facts: outcome.facts }
        : { ok: false, code: outcome.code, message: outcome.message }
    );
  });
  // A04 request 15b/15c (A2 session execution lane, 2026-10-18): the real
  // SessionExecutionPort over the ledger's AgentRunService plus the session
  // loop (SessionAdvance + SessionScheduler driven as the pump's schedule
  // phase) that claims queued inputs — one pass owns the lane: claim →
  // submit run → recover → dispatch the intents. The service the port wraps
  // materializes only after first bootstrap (the run scope needs the
  // singleton actor's tenant) while these routes mount exactly once at boot,
  // so the mounted port is a thin deferral over the frozen
  // SessionExecutionPort surface: the first call with an existing actor
  // builds the real port over the real service (agent() constructs on
  // demand) and every method forwards 1:1; before that each refuses
  // missing_service — the delegation seam's own lazyService vocabulary, and
  // unreachable in practice because a session route only answers for an
  // authenticated local actor, whose existence is exactly what agent()
  // needs. An A1 host (no ledger) mounts neither port nor loop: the
  // unavailable twin keeps its structured refusals, unchanged. The loop and
  // the earlier execution pump both pass over the SAME atomic ledger —
  // claims CAS, so redundant beats never double-execute; the loop owns the
  // session cadence, the pump keeps the delegation lane's.
  const runsLedger = runtime.context.personalLocalRuns;
  const messageLedger = new SqliteRunLedgerPort(database);
  const sessionMessages = runsLedger
    ? new SessionModelMessages(
        new SqliteSessionMessageEvidenceSource(database, runsLedger.store),
        messageLedger,
        sessions.store
      )
    : undefined;
  if (runsLedger && sessionMessages) {
    const lineage = { runs: runsLedger.store, reader: () => localSessionEvidence! };
    const officeMaintenance = sessionDocuments
      ? createLocalOfficeMaintenanceAuthorizer({
          db: database,
          runs: runsLedger.store,
          reader: lineage.reader,
          documents: sessionDocuments,
          sourceScopes: createSqliteSessionOfficeAuthorizer(database),
          documentAccess,
          attachmentMetadata: sessionAttachments.metadata,
          owner: () => owners.current(),
          authorizeCurrent: async (request, scope) => {
            const permissions = localPermissions;
            if (!permissions) throw new Error('documents_authority_unavailable');
            await permissions.assertApplicationMaintenanceSourcePermission(
              request,
              scope,
              'documents.read',
              {}
            );
            if (localPermissions !== permissions)
              throw new Error('documents_authority_unavailable');
          }
        })
      : undefined;
    localSessionEvidence = new SessionEvidenceReader({
      readInterval: (task) => database.withReadConsumerGuard(task),
      store: sessions.store,
      messages: sessionMessages,
      authorizeMaintenanceSources: withDataMaintenanceEvidence(
        createLocalMemoryMaintenanceAuthorizer({
          db: database,
          runs: runsLedger.store,
          reader: lineage.reader,
          owner: () => owners.current(),
          memory: () => {
            const host = runtime.context.get('memory');
            return host && !host.closed && localMemory && host.core === localMemory.core
              ? localMemory.provider
              : null;
          },
          ...(officeMaintenance ? { fallback: officeMaintenance } : {})
        }),
        async (...args) => {
          const service = runtime.context.get('dataApplicationHost')?.service;
          if (!localData || service !== localData)
            throw new Error('data_history_source_unavailable');
          const result = await service.authorizeMaintenanceSources(...args);
          if (runtime.context.get('dataApplicationHost')?.service !== service)
            throw new Error('data_history_source_unavailable');
          return result;
        },
        lineage
      ),
      authorizeSources: withDataHistoryEvidence(
        withOfficeHistoryEvidence(
          withCoreMemoryEvidence(
            sessionDocuments
              ? officeEvidenceAuthorizer(
                  null,
                  sessionDocuments,
                  createSqliteSessionOfficeAuthorizer(database),
                  documentAccess,
                  runsLedger.store,
                  sessionAttachments.metadata,
                  localOfficeCatalogReader
                )
              : async (_run, evidence) => evidence.map(() => 'unsupported' as const),
            () => localMemory?.provider ?? null,
            lineage
          ),
          lineage
        ),
        async (...args) => {
          const service = runtime.context.get('dataApplicationHost')?.service;
          if (!localData || service !== localData)
            throw new Error('data_history_source_unavailable');
          return service.authorizeHistorySources(...args);
        },
        lineage
      )
    });
    runtime.context.effect(
      () =>
        runtime.agentContext.addInputGuard(
          dataHistoryInputGuard(runsLedger.store, () => localSessionEvidence, lineage)
        ),
      'local-data-history-input'
    );
    runtime.context.effect(
      () =>
        runtime.agentContext.addInputGuard(
          officeHistoryInputGuard(runsLedger.store, () => localSessionEvidence, lineage)
        ),
      'local-office-history-input'
    );
    if (sessionDocuments) {
      const officeWorkingResources = createLocalOfficeWorkingResourceContributor({
        db: database,
        runs: runsLedger.store,
        documents: sessionDocuments,
        documentAccess,
        history: localSessionEvidence
      });
      runtime.context.effect(
        () => runtime.agentContext.addContributor(officeWorkingResources),
        'local-office-working-resources'
      );
    }
  }
  if (runsLedger) {
    const officeHistory =
      sessionDocuments && localSessionEvidence
        ? officeCombinedStrategy(
            runsLedger.store,
            localSessionEvidence,
            officeRunEvidenceAuthorizer(
              null,
              sessionDocuments,
              runsLedger.store,
              officeEvidenceAuthorizer(
                null,
                sessionDocuments,
                createSqliteSessionOfficeAuthorizer(database),
                documentAccess,
                runsLedger.store,
                sessionAttachments.metadata,
                localOfficeCatalogReader
              )
            ),
            'office-combined-v2'
          )
        : undefined;
    runtime.context.effect(
      () =>
        runtime.agentContext.addStrategy(
          automaticCodingContextStrategy(runsLedger.store, officeHistory ? [officeHistory] : [])
        ),
      'local-automatic-history'
    );
  }
  const validateMaintenanceSources = createLocalSessionMaintenanceSourceValidator({
    workspaceId: config.runtime.workspaceId,
    owner: resolveActor,
    principal: localExecutionPrincipal,
    reader: () => localSessionEvidence
  });
  if (runsLedger)
    await runtime.context.plugin({
      ...memoryCallPlugin({
        sessions: sessions.store,
        runs: runsLedger.store,
        ledger: messageLedger,
        memory: () => localMemory?.provider ?? null
      }),
      inject: ['memory']
    });
  registerRuntimePluginManagement(app, {
    controls: runtimePluginControls,
    entries: () => runtimeManagementEntries(runtime.composition.snapshot()),
    scopeLabel: '当前本机',
    actor: (request) =>
      request.localActor?.ownerId ? { ownerId: request.localActor.ownerId } : null,
    authorize: async (request) => {
      const current = await resolveActor();
      const actor = request.localActor;
      return (
        !!current?.ownerId &&
        current.ownerId === actor?.ownerId &&
        current.userId === actor.userId &&
        current.tenantId === actor.tenantId
      );
    }
  });
  registerUIPluginState(app, {
    authenticated: (request) => !!request.localActor,
    snapshot: () => runtime.composition.snapshot()
  });
  let peerEventRoutes: import('./session-events.js').SessionEventRouteOptions | undefined;
  registerSessionFeedbackRoutes(app, {
    feedback: await SqliteReplyFeedbackStore.open(database),
    store: sessions.store,
    resolveActor: (request) => request.localActor ?? null
  });
  const mountEventRoutes = (options: import('./session-events.js').SessionEventRouteOptions) => {
    peerEventRoutes = options;
    registerSessionEventRoutes(app, options);
  };
  let peerRunRoutes: import('./runs.js').RunRoutesOptions | undefined;
  const mountRunRoutes = (options: import('./runs.js').RunRoutesOptions) => {
    peerRunRoutes = options;
    registerRunRoutes(app, options);
  };
  mountEventRoutes({
    ...(localConnectionInteractions
      ? {
          connectionRequests: {
            interactions: localConnectionInteractions,
            principalOf: (request) => peerRunRoutes?.principalOf?.(request) ?? null
          }
        }
      : {}),
    workspaceId: config.runtime.workspaceId,
    observeActivity: (actor, sessionId) =>
      nativeCatalogLinks?.history(actor, sessionId) ?? Promise.resolve(),
    refreshActivity: async (scope, sessionId) => {
      await sessionLoop?.refreshActivity(scope, sessionId);
    },
    memoryCalls: () => runtime.context.get('memoryCalls'),
    store: sessions.store,
    reader: new SessionEventReader({ store: sessions.store }),
    projection: new SessionItemProjection({ store: sessions.store }),
    hub: bridge?.previewHub ?? new SessionPreviewHub(),
    resolveActor: (request) => request.localActor,
    ...(sessionApplicationGuard ? { application: sessionApplicationGuard } : {}),
    ...(sessionMessages
      ? {
          reconcileMessages: async (scope, sessionId) => {
            await sessionMessages.reconcile(scope, sessionId);
            if (!externalStore || !runsLedger) return;
            const providers = (await import('@keeco/contracts')).externalAgentProviderSchema
              .options;
            for (const activity of (
              await Promise.all(
                providers.map((provider) =>
                  externalStore!.forProvider(provider).activities(sessionId)
                )
              )
            ).flat()) {
              if (!activity.externalCallId) {
                await projectExternalActivity(sessions.store, scope, activity);
                continue;
              }
              if (!activity.runId) continue;
              // The session's saved call references resolve to a currently authorized run.
              const run = await runsLedger.store.getRun(activity.runId);
              if (
                run?.tenantId !== scope.tenantId ||
                run.input.sessionContext?.sessionId !== sessionId
              )
                continue;
              await projectExternalActivity(sessions.store, scope, activity, run);
            }
          }
        }
      : {}),
    ...(runsLedger
      ? {
          hydrateItems: (scope, items) =>
            hydrateSessionItems(scope, items, {
              questions: sessions.delegations,
              runs: runsLedger.store,
              ledger: messageLedger,
              admission: sessions.admission,
              resources: {
                getSurface: (scope, id) =>
                  localSessionCapabilities?.surfaces.getSurface(scope, id) ?? Promise.resolve(null)
              },
              runBelongsToSession: async (runId, sessionId) => {
                const run = await runsLedger.store.getRun(runId);
                return (
                  run?.tenantId === scope.tenantId &&
                  run.sessionId === sessionId &&
                  run.runRole !== 'child'
                );
              }
            })
        }
      : {})
  });
  if (runsLedger) {
    const agent = async () => {
      const service = await runsLedger.agent();
      if (!service)
        throw Object.assign(new Error('execution_service_unavailable'), { statusCode: 503 });
      return service;
    };
    mountRunRoutes({
      interactionOwner: new GenuiInteractions(),
      ...(localConnectionInteractions
        ? { connectionInteractions: localConnectionInteractions }
        : {}),
      service: {
        submit: async (...args) => (await agent()).submit(...args),
        cancel: async (...args) => (await agent()).cancel(...args),
        rewind: async (...args) => (await agent()).rewind(...args)
      },
      store: runsLedger.store,
      scope: { tenantId: '', workspaceId: config.runtime.workspaceId },
      monitor: runtime.monitor,
      principalOf: (request) => {
        const principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
        if (principal?.kind !== 'local-owner') return null;
        return {
          tenantId: principal.scope.tenantId,
          workspaceId: config.runtime.workspaceId,
          subject: { kind: 'user', id: principal.scope.userId },
          source: 'trusted-local',
          delegatedBy: null,
          localOwnerAuthentication: {
            kind: 'local-owner',
            ownerId: principal.ownerId,
            deviceId: principal.deviceId,
            proof: principal.proof
          }
        };
      },
      kickExecution: () => {
        executionPump?.kick();
        sessionLoop?.kick();
      },
      routeRun: async (run) => (await bridge?.router.route(run.id)) ?? 'unrouted',
      ...(bridge ? { cancelBridgedRun: (id) => bridge.orchestrator.cancelBridgedRun(id) } : {}),
      bridgedApprovals: new SqliteRunToolApprovalPort(database),
      ...(localPermissions ? { capabilityPermissions: localPermissions } : {})
    });
  }
  let sessionLoop: ReturnType<typeof createPersonalLocalSessionLoop> | undefined;
  const sessionKick = (): void => {
    sessionLoop?.kick();
  };
  const localSteer = runsLedger
    ? createSessionSteerDelivery({
        getRun: (id) => runsLedger.store.getRun(id),
        legacy: () => ({
          steerInput: async (id, input) => {
            const agent = await runsLedger.agent();
            return agent ? agent.steerInput(id, input) : { outcome: 'run_not_found' };
          }
        }),
        ...(bridge ? { bridge: bridge.orchestrator } : {})
      })
    : undefined;
  let localModelRouting: import('@keeco/execution-plane').SessionModelSelectionPort | undefined;
  const lazySessionExecution: SessionExecutionPort | undefined =
    runsLedger === undefined
      ? undefined
      : (() => {
          let real: ReturnType<typeof createAgentRunSessionExecutionPort> | undefined;
          const portOf = async (): Promise<ReturnType<
            typeof createAgentRunSessionExecutionPort
          > | null> => {
            if (real !== undefined) return real;
            const agent = await runsLedger.agent();
            // Pre-bootstrap: refuse now and retry on the NEXT call — no
            // caching a null (the actor session auth proves is what
            // agent() needs to construct).
            if (agent === null) return null;
            real = createAgentRunSessionExecutionPort({
              h2h: companion,
              ...(localModelRouting
                ? {
                    modelSelection: {
                      select: (request, signal) =>
                        runtime.context.get('modelRouting')?.select(request, signal) ??
                        Promise.resolve(null)
                    }
                  }
                : {}),
              ...(secrets
                ? {
                    autoCompaction: createLocalSessionAutoCompaction({
                      sources: validateMaintenanceSources,
                      db: database,
                      catalog: () => catalogServices.get()?.catalog,
                      credentials: async () => new ProviderCredentialResolver(await secrets.box()),
                      ...(delegationBilling.billing ? { wrap: delegationBilling.billing.wrap } : {})
                    })
                  }
                : {}),
              ...(localSteer ? { steer: localSteer } : {}),
              runs: agent,
              graphRuns: () => agent,
              ...(localAuthoring ? { commands: localAuthoring.commands } : {}),
              ...(localAgents
                ? {
                    resolveAgent: createSessionAgentResolver(
                      localAgents.lifecycle,
                      localWorkflows?.pins ?? localAgents.pins
                    )
                  }
                : {}),
              ...(config.runtime.maxConcurrentDebugRuns !== null
                ? {
                    debugQuota: createDebugRunQuota(runsLedger.store, {
                      workspaceId: config.runtime.workspaceId,
                      maxConcurrentDebugRuns: config.runtime.maxConcurrentDebugRuns
                    })
                  }
                : {}),
              runStore: runsLedger.store,
              sessionNotices: async (principal, sessionId) => {
                const actor = await actorResolution.resolve();
                if (
                  !actor ||
                  principal.subject.kind !== 'user' ||
                  actor.userId !== principal.subject.id ||
                  actor.tenantId !== principal.tenantId
                )
                  return [];
                return [
                  ...(actor.ownerId
                    ? await meetings.notices({ ...actor, ownerId: actor.ownerId }, sessionId)
                    : []),
                  ...(localAuthoring
                    ? await localAuthoring.contextNotices(principal, sessionId)
                    : [])
                ];
              },
              workspaceId: config.runtime.workspaceId,
              // Seal exactly the tools provided by the mounted plugin owners.
              nativeTools: localTools?.capabilities ?? [],
              defaultSessionPlugins: async (principal) =>
                localData ? localData.defaultSessionPlugins(principal) : [],
              ...(externalDiscovery && localPermissions
                ? {
                    externalAgents: {
                      require: async (principal, provider) => {
                        await externalDiscovery!.require(provider);
                        if (
                          principal.subject.kind !== 'user' ||
                          !(await externalAgentAuthorized(
                            localPermissions!,
                            principal.subject.id,
                            provider
                          ))
                        )
                          throw new Error('external_agent_authorization_required');
                        if (
                          externalSetup &&
                          !['deepseek-harness', 'openclaw', 'hermes-agent'].includes(provider)
                        ) {
                          const identity = await localPermissions!.identity(
                            permissionSource(principal)
                          );
                          const ready = await externalSetup.check(identity.subjectId, provider);
                          if (!['signed-in', 'configured'].includes(ready.authentication))
                            throw new Error(
                              ready.authentication === 'error'
                                ? 'external_agent_connection_check_failed'
                                : 'external_agent_login_required'
                            );
                        }
                      }
                    }
                  }
                : {}),
              session: {
                store: sessions.store,
                admission: sessions.admission,
                attachments: sessionAttachments,
                documentInput: async (principal, validate, action) => {
                  const current = async () => {
                    if (!(await connectionActorActive(principal)))
                      throw new Error('document_session_principal_revoked');
                    await validate();
                  };
                  return documentAccess(
                    { tenantId: principal.tenantId, userId: principal.subject.id },
                    'read',
                    current,
                    action
                  );
                },
                validateAttachmentInput: (actor, validate) =>
                  fileInput(actor, async () => undefined, validate),
                ...(localSessionCapabilities
                  ? { resources: localSessionCapabilities.resources }
                  : {}),
                ...(attachmentParsing
                  ? {
                      extractAttachmentText: attachmentParsing.extractAttachmentText,
                      understandAttachment: attachmentParsing.understandAttachment
                    }
                  : {}),
                ...(sessionDocuments ? { documents: sessionDocuments } : {})
              },
              ...(sessionMessages ? { messages: sessionMessages } : {})
            });
            return real;
          };
          return {
            async preflight(input: Parameters<SessionExecutionPort['preflight']>[0]) {
              const port = await portOf();
              return port === null
                ? { ok: false, reason: 'missing_service' }
                : port.preflight(input);
            },
            async submitRun(input: Parameters<SessionExecutionPort['submitRun']>[0]) {
              const port = await portOf();
              if (port === null) return { outcome: 'refused', reason: 'missing_service' };
              const outcome = await port.submitRun(input);
              if (outcome.outcome === 'created' || outcome.outcome === 'duplicate') {
                submissionWake.wake?.(outcome.runId);
              }
              return outcome;
            },
            async cancelRun(tenantId: string, runId: string) {
              const port = await portOf();
              return port === null ? false : port.cancelRun(tenantId, runId);
            },
            // Optional members of the frozen interface: the real port
            // implements both, and an absent one would forward as an honest
            // refusal/null rather than crash the wrapper.
            async revalidateRun(tenantId: string, runId: string) {
              const port = await portOf();
              return (
                port?.revalidateRun?.(tenantId, runId) ?? {
                  ok: false,
                  reason: port === null ? 'missing_service' : 'revalidate_unavailable'
                }
              );
            },
            async runStatus(tenantId: string, runId: string) {
              const port = await portOf();
              return port?.runStatus?.(tenantId, runId) ?? null;
            }
          };
        })();
  const sessionTitles = new SessionTitles({
    store: sessions.store,
    firstInputText: firstInputTextOf(sessions.admission)
  });
  const titleGovernance = secrets && runsLedger ? await localModelGovernance(database) : null;
  // Task8 §4 / root-consumer note 4: detached title jobs outlive the accepting
  // request, so neither the model consumption nor the later rename may inherit
  // a route guard. Each obtains a FRESH authorization interval for the original
  // initiating user — read at model dispatch, manage at rename — while the
  // original shutdown/model/quota paths and Task7 lifecycle fences stay as
  // they are. Non-application errors keep propagating to the job's onError.
  // Root-consumer notes 7+9: the authoritative background check runs at the
  // FINAL dispatch seam (after actor/credential/model resolution), for the
  // ORIGINAL initiating user, over the provenance of every content line the
  // prompt actually carries — inside one retained application-policy interval
  // whose predicates the read consumer rechecks atomically before disclosure.
  const sessionTitleDispatchGuard = createSessionTitleDispatchGuard({
    ...(localPermissions ? { permissions: localPermissions } : {}),
    store: sessions.store,
    readInterval: (task) => database.withReadConsumerGuard(task),
    // 2026-11-01 root decision: the source rows the derivation consumed are
    // enlisted as withCommitGuard predicates, so the read consumer's final
    // fence rechecks the SOURCE session/membership state (policy_revision,
    // lifecycle, history head, member boundary) atomically with the
    // application predicate — a late narrowing is a refusal, never a stale
    // authorization.
    snapshotStatements: sessionTitleSourceSnapshotStatements,
    enlistStatements: (statements, task) => database.withCommitGuard(statements, task)
  });
  const sessionTitlePublication = localPermissions
    ? sessionTitlePublicationOf({
        permissions: localPermissions,
        dispatch: sessionTitleDispatchGuard,
        enlist: (statements, task) => database.withCommitGuard(statements, task)
      })
    : undefined;
  const sessionTitleGeneration =
    secrets && titleGovernance
      ? new SessionTitleGeneration({
          titles: sessionTitleRenameOf(localPermissions, sessionTitles),
          ...(sessionTitlePublication ? { publication: sessionTitlePublication } : {}),
          store: sessions.store,
          admission: sessions.admission,
          complete: async ({
            tenantId,
            userId,
            modelIdentifier,
            instruction,
            prompt,
            signal,
            sourceSessionId,
            sourceEvidence
          }) => {
            // Fail fast on already-known-bad state; the AUTHORITATIVE check is
            // the dispatch seam below, which fires after the awaited
            // actor/credential/model resolution a revoke can land inside.
            if (
              await sessionTitleDispatchGuard.denied({
                tenantId,
                userId,
                sourceSessionId,
                sourceEvidence
              })
            )
              return null;
            const actor = await actorResolution.resolve();
            if (!actor || actor.tenantId !== tenantId || actor.userId !== userId)
              throw new Error('session_title_actor_unavailable');
            // Fresh interval at the final dispatch seam: app permission AND
            // current source reading position over the prompt's actual
            // provenance, for the original initiating user. A refusal here
            // aborts BEFORE any external request; the caller treats it as an
            // honest no-title round, never a retry.
            const assertDispatch = () =>
              sessionTitleDispatchGuard.assert({
                tenantId,
                userId,
                sourceSessionId,
                sourceEvidence
              });
            if (isConnectedModel(modelIdentifier)) {
              return withSessionTitleDispatchRefusal(() =>
                connectedModels.completeText(actor, modelIdentifier, {
                  instruction,
                  prompt,
                  signal,
                  beforeDispatch: assertDispatch
                })
              );
            }
            const catalog = catalogServices.get()?.catalog;
            if (!catalog) throw new Error('session_title_model_unavailable');
            const call = createGovernedAdHocModelCall({
              goalBudget: createGoalModelBudgetResolver({
                runs: {
                  getRun: async (id) => runtime.context.personalLocalRuns?.store.getRun(id) ?? null
                },
                admission: runtime.context.personalLocalSessions.admission,
                goals: runtime.context.personalLocalSessions.store
              }),
              store: catalog,
              policy: new PersonalLocalModelAccessPolicy(catalog, async (principal) => [principal]),
              credentials: new ProviderCredentialResolver(await secrets.box()),
              ...titleGovernance
            });
            const response = await withSessionTitleDispatchRefusal(() =>
              call({
                tenantId,
                userId,
                modelIdentifier,
                generate: {
                  transcript: [{ role: 'user', content: prompt }],
                  tools: [],
                  instructions: [instruction],
                  stream: false,
                  signal,
                  beforeDispatch: async () => {
                    await assertDispatch();
                  }
                }
              })
            );
            return typeof response?.content === 'string' ? response.content : null;
          },
          onError: (sessionId, error) =>
            app.log.warn({ err: error, sessionId }, 'session_title.generation_failed')
        })
      : undefined;
  if (sessionTitleGeneration) app.addHook('onClose', () => sessionTitleGeneration.close());
  const sessionContext = new SessionContextService({
    store: sessions.store,
    admission: sessions.admission,
    runs: {
      getRun: async (tenantId, runId) => {
        const run = await runsLedger?.store.getRun(runId);
        return run?.tenantId === tenantId ? { runId, output: run.output } : null;
      },
      ...(sessionMessages
        ? {
            createContextReader: (tenantId: string, sessionId: string) =>
              sessionMessages.createContextReader(tenantId, sessionId),
            getMessage: (tenantId: string, sessionId: string, runId: string, callId: string) =>
              sessionMessages.getMessage(tenantId, sessionId, runId, callId),
            getCall: (tenantId: string, sessionId: string, runId: string, callId: string) =>
              sessionMessages.getCall(tenantId, sessionId, runId, callId)
          }
        : {})
    }
  });
  let peerSessionRoutes: import('./sessions.js').SessionRouteOptions | undefined;
  const sessionService = mountLocalSessionRoutes(app, {
    ...(meetingSkillService ? { scenarioSkills: meetingSkillService } : {}),
    onRoutesReady: (routes) => {
      peerSessionRoutes = routes;
    },
    personalCompanion: companion.sessions,
    context: sessionContext,
    ...(localData ? { commandPlugins } : {}),
    ...(secrets
      ? {
          compactAutomatically: createRequestedSessionCompaction({
            store: sessions.store,
            admission: sessions.admission,
            context: sessionContext,
            ...(sessionApplicationGuard ? { application: sessionApplicationGuard } : {}),
            workspaceId: config.runtime.workspaceId,
            compact: createLocalSessionAutoCompaction({
              sources: validateMaintenanceSources,
              db: database,
              catalog: () => catalogServices.get()?.catalog,
              credentials: async () => new ProviderCredentialResolver(await secrets.box()),
              ...(delegationBilling.billing ? { wrap: delegationBilling.billing.wrap } : {})
            })
          })
        }
      : {}),
    projects,
    ...(nativeCatalogLinks ? { nativeSources: nativeCatalogLinks } : {}),
    store: sessions.store,
    admission: sessions.admission,
    titles: sessionTitles,
    ...(sessionTitleGeneration
      ? { onInputAccepted: (...args) => sessionTitleGeneration.afterInput(...args) }
      : {}),
    workspaceId: config.runtime.workspaceId,
    ...(lazySessionExecution === undefined ? {} : { execution: lazySessionExecution }),
    ...(runsLedger === undefined ? {} : { kick: sessionKick }),
    ...(sessionApplicationGuard ? { application: sessionApplicationGuard } : {}),
    authorityCeiling: {
      factsOf: (request) =>
        authorityFacts.get(request) ?? {
          ok: false,
          code: 'authority_subject_unknown',
          message: 'authority facts unresolved for this request'
        }
    }
  });
  registerPersonalCompanionRoutes(
    app,
    null,
    config.runtime.workspaceId,
    sessionService,
    companion,
    {
      actor: (request) => request.localActor ?? null,
      canStartGreeting: async (_actor, request) => {
        const accountId = request.localActor?.ownerId;
        return !!(accountId && (await companionModels?.(accountId, { mode: 'account-default' })));
      },
      failed: async (inputId) =>
        (
          await database.query(
            `SELECT 1 FROM session_inputs i
      LEFT JOIN agent_runs r ON r.session_id=i.session_id AND r.idempotency_key='session-input:' || i.id
      WHERE i.id=? AND (i.status IN ('rejected','withdrawn') OR r.status IN ('failed','canceled'))`,
            [inputId]
          )
        ).rows.length > 0
    }
  );
  const nativeStatus =
    externalDiscovery && nativeCatalogLinks && externalStore
      ? new NativeRunningAgents({
          claudeExecutable: async () =>
            (await externalDiscovery.configuration('claude-code'))?.executable,
          ...(nativeLibrary ? { library: (provider) => nativeLibrary.read(provider) } : {})
        })
      : undefined;
  if (nativeStatus) app.addHook('onClose', () => nativeStatus.close());
  if (runsLedger)
    registerRunningAgentRoutes(app, {
      service: RunningAgents.sqlite(database, async (actor, provider, runId, callId) => {
        const call = await externalStore?.forProvider(provider).find(runId, callId);
        return !!call && call.ownerId === actor.ownerId && call.state === 'dispatched';
      }),
      ...(nativeStatus && nativeCatalogLinks && externalDiscovery
        ? {
            original: new LocalNativeRunningAgents({
              db: database,
              observer: nativeStatus,
              links: nativeCatalogLinks,
              installed: async () =>
                (await externalDiscovery.scan())
                  .filter((agent) => agent.installed && agent.state !== 'disabled')
                  .map((agent) => agent.provider)
            })
          }
        : {}),
      workspaceId: config.runtime.workspaceId,
      actor: (request) =>
        request.localActor
          ? {
              tenantId: request.localActor.tenantId,
              userId: request.localActor.userId,
              ownerId: request.localActor.ownerId
            }
          : null,
      installed: async () =>
        ((await externalDiscovery?.scan()) ?? [])
          .filter((agent) => agent.installed && agent.state !== 'disabled')
          .map((agent) => agent.provider)
    });
  if (lazySessionExecution) {
    const budgetReservations = (await localModelGovernance(database)).quotaGuard.reservations;
    localSessionCapabilities = await openLocalSessionCapabilities({
      ...(observeCalendar ? { observeCalendar } : {}),
      documentAccess,
      authorityCeiling: {
        factsOf: (request) =>
          authorityFacts.get(request) ?? {
            ok: false,
            code: 'authority_subject_unknown',
            message: 'authority facts unresolved for this request'
          }
      },
      app,
      ...(budgetReservations ? { budgetReservations } : {}),
      context: runtime.context,
      db: database,
      store: sessions.store,
      admission: sessions.admission,
      delegations: sessions.delegations,
      resourceStore: sessionResources,
      sessions: sessionService,
      execution: lazySessionExecution,
      remote: {
        delegate: async (scope, sessionId, input, target, extras) => {
          const resolved = await delegationInitiator?.();
          const parent = await runsLedger!.store.getRun(input.parentRunId);
          if (
            !resolved ||
            resolved.tenantId !== scope.tenantId ||
            !parent ||
            parent.status !== 'running' ||
            parent.barrier.active
          )
            throw new Error('remote_delegation_source_unavailable');
          let bounded = input;
          if (/^device:[a-f0-9-]{36}:[a-f0-9-]{36}$/.test(target)) {
            const actor = await resolveActor();
            const destination = actor?.ownerId
              ? (await peerDelegation?.targets(actor.ownerId))?.find(
                  (t) => t.target === target && 'tools' in t
                )
              : null;
            if (!destination || !('tools' in destination) || !destination.execution)
              throw new Error('peer_task_target_unavailable');
            const predecessorValue = (input.context?.inputs as Record<string, unknown> | undefined)
              ?.sealedRunContinuation;
            const predecessor = predecessorValue
              ? readRemoteRunContinuationRef(predecessorValue)
              : null;
            if (predecessor) {
              const sealed = await runsLedger!.store.getCheckpoint(predecessor.checkpointId);
              const source = await runsLedger!.store.getRun(predecessor.sourceRunId);
              if (
                !sealed ||
                sealed.reason !== 'sealed-remote-continuation-v1' ||
                JSON.stringify(
                  remoteRunContinuationReference(readRemoteRunContinuation(sealed.state))
                ) !== JSON.stringify(predecessor) ||
                source?.tenantId !== scope.tenantId ||
                source.input.principal?.subject.id !== parent.input.principal?.subject.id ||
                !['canceled', 'failed', 'succeeded'].includes(source.status)
              )
                throw new Error('run_continuation_not_sealed');
            }

            if (
              predecessor &&
              (predecessor.targetScope !== target ||
                predecessor.delegationId !== input.delegationId ||
                extras.hardDeadline > predecessor.deadlineAt)
            )
              throw new Error('run_continuation_boundary_mismatch');
            const allowed = new Set(parent.binding?.tools.map((t) => t.capability) ?? []);
            const capabilities = destination.tools.filter(
              (c) =>
                allowed.has(c) &&
                (!predecessor || predecessor.capabilities.includes(c)) &&
                ![
                  'session.delegate',
                  'session.continue.remote',
                  'session.delegation.respond'
                ].includes(c)
            );
            // Reserve from the SAME parent Run ledger used by local child runs.
            // The durable delegation identity makes lost replies/retries reuse this allowance.
            const reservation = await runsLedger!.store.reserveChildBudget?.(
              scope.tenantId,
              parent.id,
              input.delegationId,
              {
                ...parent.budget,
                maxCalls: Math.min(
                  parent.budget.maxCalls ?? Infinity,
                  destination.execution.maxCalls,
                  predecessor?.maxCalls ?? Infinity
                ),
                runDeadlineMs: Math.max(
                  0,
                  Math.min(extras.hardDeadline - Date.now(), destination.execution.runDeadlineMs)
                )
              },
              new Date()
            );
            if (!reservation) throw new Error('remote_child_budget_unavailable');
            bounded = { ...input, authorityCeiling: { capabilities, budget: reservation.budget } };
            extras = {
              ...extras,
              hardDeadline: Math.min(
                extras.hardDeadline,
                reservation.deadlineAt ?? extras.hardDeadline
              )
            };
          }
          if (bounded !== input && Buffer.byteLength(JSON.stringify({ bounded, extras })) > 30000)
            throw new Error('peer_task_request_too_large');
          return resolved.initiator.delegate(scope, sessionId, bounded, target, extras);
        }
      },
      artifacts,
      ...(sessionDocuments ? { documents: sessionDocuments } : {}),
      kick: sessionKick,
      workspaceId: config.runtime.workspaceId
    });
  }
  if (runtime.context.peerConnections && peerSessionRoutes) {
    const cloudFetch = options.outboundEnrollment?.fetchImpl ?? fetch;
    const closePeerSessions = await localPeerSessions({
      attachments: new DocumentHostAttachments(artifacts, meta),
      peer: runtime.context.peerConnections.service,
      clouds: new ConnectedPeerSessions({
        links: new SqliteAccountConnections(database, outboundSealer),
        credentials: deviceTrust,
        verifyInstance: (connection) => verifyConnectionInstance(connection, cloudFetch),
        fetchImpl: cloudFetch
      }),
      db: database,
      routes: peerSessionRoutes,
      ...(localSessionCapabilities ? { questions: localSessionCapabilities.genui } : {}),
      ...(peerEventRoutes ? { events: peerEventRoutes } : {}),
      ...(peerRunRoutes ? { runs: peerRunRoutes } : {}),
      actor: resolveActor,
      authority: (ownerId) =>
        authorityCeilingSource.ceiling({
          subject: { kind: 'local-owner', ownerId },
          workspaceId: config.runtime.workspaceId
        })
    });
    app.addHook('onClose', closePeerSessions);
    if (runtime.context.personalLocalRuns) {
      const unbind = runtime.context.personalLocalRuns.store.bindPeerSessionAuthorization(
        async (evidence) => {
          const result = PeerSessionBindingSchema.safeParse(evidence);
          return (
            result.success &&
            runtime.context.peerConnections.service.authorization.permitsSession(result.data)
          );
        }
      );
      app.addHook('onClose', async () => {
        unbind();
      });
    }
  }
  if (runsLedger !== undefined) {
    if (localAgents)
      localAutomation = await openLocalAutomation({
        composition: runtime.composition,
        controls: runtimePluginControls,
        app,
        context: runtime.context,
        db: database,
        agents: localAgents,
        ledger: runsLedger.store,
        agent: () => runsLedger.agent(),
        resolver: () => localBindingAuthority,
        sessions: sessionService,
        store: sessions.store,
        admission: sessions.admission,
        questions: sessions.delegations,
        workspaceId: config.runtime.workspaceId,
        kick: sessionKick,
        route: (id) => bridge?.router.route(id) ?? Promise.resolve('legacy')
      });
    if (localAutomation && localMemory)
      await runtime.context.plugin(memoryChangeSourcePlugin(() => localMemory!.core));
    sessionLoop = createPersonalLocalSessionLoop({
      runs: {
        recover: async (limit) => {
          const agent = await runsLedger.agent();
          return agent === null ? 0 : agent.recover(limit);
        },
        dispatchReady: async (limit) => {
          const agent = await runsLedger.agent();
          return agent === null ? 0 : agent.dispatchReady(limit);
        }
      },
      service: sessionService,
      admission: sessions.admission,
      store: sessions.store,
      goals: sessions.store,
      // T11 run facts over the same SQLite owner (the sessions-delegation
      // projection passthrough rides the same store the routes read).
      runFacts: createSqliteRunFactsPort({
        runs: runsLedger.store,
        ledger: new SqliteRunLedgerPort(database),
        approvals: new SqliteRunToolApprovalPort(database),
        skills: {
          describe: async (tenantId, ids) =>
            new Map(
              (localSkills ? await localSkills.service.listSkills(tenantId) : [])
                .filter((s) => ids.includes(s.id))
                .map((s) => [
                  s.id,
                  {
                    ...assetLocalization(s),
                    name:
                      assetLocalization(s).name ?? assetLocalization({ name: s.name }).name ?? '',
                    description:
                      assetLocalization(s).description ??
                      assetLocalization({ description: s.description }).description ??
                      '',
                    enterpriseProvided: false
                  }
                ])
            )
        }
      }),
      delegations: sessions.delegations,
      recoverRuns: async () => {
        await bridge?.router.adopt();
      },
      recoverCapabilities: async () => {
        await localSessionCapabilities?.recover();
        await companionNotifications.pump();
        const actor = await resolveActor();
        if (actor?.ownerId)
          await companionGoalMigration?.recover({ ...actor, ownerId: actor.ownerId });
      },
      ...(localSessionCapabilities ? { artifacts: localSessionCapabilities.artifacts } : {}),
      ...(localSteer ? { steer: localSteer } : {}),
      steerAttachments: {
        parseDocument: documentAccess,
        validateInput: (actor, validate) => fileInput(actor, async () => undefined, validate),
        read: (actor, id) => sessionAttachments.read(actor, id),
        ...(attachmentParsing
          ? {
              understand: (actor, id) => attachmentParsing!.understandAttachment(actor, id),
              extractText: (actor, id) => attachmentParsing!.extractAttachmentText(actor, id)
            }
          : {})
      },
      ...(sessionTitleGeneration ? { titles: sessionTitleGeneration } : {}),
      onSessionError: (sessionId, err) =>
        app.log.warn({ err, sessionId }, 'personal-local session advance failed'),
      onError: (error, phase) =>
        app.log.warn(error, `personal-local session loop ${phase} pass failed`)
    });
    executionPump?.start();
    executionPump?.kick();
    sessionLoop.start();
    sessionLoop.kick();
  }
  mountLocalArtifactRoutes(app, {
    service: artifacts,
    forRequest: (request, actor) => {
      const principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
      if (!localFileAdmission || principal?.kind !== 'local-owner')
        throw Object.assign(new Error('文件服务暂不可用。'), {
          statusCode: 503,
          applicationPublicMessage: '文件服务暂不可用。'
        });
      return localFileArtifacts(
        artifacts,
        meta,
        localFileAdmission,
        { kind: 'human', principal },
        actor
      );
    }
  });
  mountLocalAgentAttachments(
    app,
    artifacts,
    meta,
    attachmentParsing?.extractAttachmentText,
    async (request, actor, capability, args, action) => {
      const principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
      if (!localFileAdmission || principal?.kind !== 'local-owner')
        throw Object.assign(new Error('文件服务暂不可用。'), {
          statusCode: 503,
          applicationPublicMessage: '文件服务暂不可用。'
        });
      const attachmentId = args['attachmentId'];
      const work = () =>
        localFileAdmission!({ kind: 'human', principal }, actor, capability, args, action);
      return typeof attachmentId === 'string'
        ? whiteboardMaterial.read(actor, attachmentId, () =>
            meetingAudio.read(actor, attachmentId, work)
          )
        : work();
    },
    (request, actor, id, action) =>
      documentAccess(
        actor,
        'read',
        async () => {
          const principal = (request as { keecoPrincipal?: Principal | null }).keecoPrincipal;
          if (!localFileAdmission || principal?.kind !== 'local-owner')
            throw Object.assign(new Error('附件解析缺少本机所有者。'), {
              statusCode: 403,
              applicationPublicMessage: '附件解析缺少本机所有者。'
            });
          await localFileAdmission(
            { kind: 'human', principal },
            actor,
            'files.read',
            { attachmentId: id },
            async () => {}
          );
        },
        action
      ),
    (request, actor, attachment, publish, consume) =>
      meetingAudio.publish(
        actor,
        (request.query ?? {}) as Record<string, unknown>,
        attachment,
        publish,
        (result) => consume({ ...result, id: result.artifactId ?? result.id })
      )
  );
  // /me (A05 desktop request): the frozen frontend's AuthContext probes
  // /api/center/v1/me (authApi.me) right after login; without it a logged-in
  // local-default session still renders as signed-out. Same principal as
  // every other local surface — the singleton actor — with the identity
  // domain's own user row supplying the presentation facts. The alias pair
  // mirrors the cloud's meHandler exactly (one handler, two spellings); no
  // self/center semantics live in the path.
  const meHandler = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = request.localActor;
    if (!actor?.ownerId) {
      return reply.code(401).send({
        error: {
          code: 'AUTHENTICATION_REQUIRED',
          message: '请重新打开 KeeCo。',
          requestId: request.id
        }
      });
    }
    const owner = await owners.current();
    if (!owner || owner.ownerId !== actor.ownerId) return reply.code(401).send();
    const unified = await localOwnerView(request);
    return {
      ...(await owners.view(owner)),
      ...(unified?.kind === 'local-owner' ? unified : {}),
      scope: { tenantId: actor.tenantId, userId: actor.userId },
      productSurface: 'application' as const,
      managementAvailable: options.hostProfile !== 'mobile',
      roles: options.hostProfile === 'mobile' ? [] : ['system_admin'],
      unavailableFeatures: LOCAL_UNAVAILABLE_FEATURES.filter(
        (feature) =>
          (feature !== 'asr' || !secrets) &&
          (feature !== 'agentCatalog' || !localAgents) &&
          (feature !== 'workflowCatalog' || !localWorkflows) &&
          (feature !== 'sessionAuthoring' || !localAuthoring)
      )
    };
  };
  app.get('/api/v1/me', meHandler);
  app.get('/api/center/v1/me', meHandler);
  if (secrets) {
    const catalog = runtime.context.personalLocalModelCatalog.catalog;
    const credentials = new ProviderCredentialResolver(await secrets.box());
    const modelService = new ModelCatalogService(
      catalog,
      credentials,
      new ProviderProbe({ store: catalog, credentials }),
      new PersonalLocalModelAccessPolicy(catalog, async (principal) => [principal]),
      // B04 parity: a provider change hot-swaps the governed route set for
      // subsequent dispatches (in-flight requests keep the registration
      // they resolved, C08.12). The holder is unfilled on hosts without the
      // A2 bridge — the catalog then serves reads/writes only, as before.
      () => catalogRouteRefresh.refresh?.()
    );
    companionModels = async (accountId, selection) => {
      const actor = await resolveActor();
      if (!actor || actor.ownerId !== accountId) return null;
      const catalogActor = { ...actor, admin: false };
      const id =
        selection.mode === 'fixed'
          ? selection.modelId
          : (await connectedModels.defaultView(catalogActor, modelService, catalog))
              .effectiveModelId;
      if (!id) return null;
      const rows = [
        ...(await modelService.listModelsForUser(catalogActor, 'execution', 'language')),
        ...(await connectedModels.views(
          { tenantId: actor.tenantId, userId: actor.userId },
          'language'
        ))
      ];
      return rows.some((row) => row.id === id || row.modelId === id) ? id : null;
    };
    localModelRouting = await mountModelRouting({
      composition: runtime.composition,
      controls: runtimePluginControls,
      app,
      context: runtime.context,
      store: await modelRoutingStore({ sqlite: database }),
      actor: async (request) => {
        const actor = request.localActor;
        if (!actor?.ownerId) throw new Error('authentication_required');
        return { ...actor, ownerId: actor.ownerId, admin: false };
      },
      executionActor: async (request) => {
        const actor = await resolveActor();
        if (
          !actor?.ownerId ||
          request.principal.subject.kind !== 'user' ||
          request.principal.subject.id !== actor.userId ||
          request.principal.tenantId !== actor.tenantId
        )
          throw new Error('authentication_required');
        return { ...actor, ownerId: actor.ownerId, admin: false };
      },
      models: async (actor) => [
        ...(await modelService.listModelsForUser(actor, 'execution', 'language')),
        ...(await connectedModels.views(
          { tenantId: actor.tenantId, userId: actor.userId! },
          'language'
        ))
      ],
      defaultModel: (actor) => connectedModels.defaultView(actor, modelService, catalog)
    });
    registerRuntimeModeRoutes(app, {
      resolveActor: (request) => request.localActor,
      resolveReadiness: async (actor) =>
        nativeRuntimeModeReadiness(
          (Boolean(localTools) &&
            (
              await modelService.listModelsForUser(
                { ...actor, admin: false },
                'execution',
                'language'
              )
            ).length > 0) ||
            (await connectedModels.list(actor)).length > 0
        )
    });
    const modelSourceAuthority = localModelStoreAuthority(resolveActor);
    const modelDescriptors = new ModelDescriptorRevisionService(catalog);
    const modelStoreSource = new ModelAppStoreSource(
      runtime.context.appStore.catalog,
      modelDescriptors,
      modelSourceAuthority
    );
    runtime.context.appStore.attachModelSource(modelStoreSource);
    registerModelStorePublication(app, {
      source: modelStoreSource,
      descriptors: modelDescriptors,
      authority: modelSourceAuthority,
      services: runtime.context.appStore,
      current: () => runtime.context.appStore,
      actor: (request) => {
        const actor = request.localActor;
        if (!actor) throw new Error('Local model actor required');
        return { ...actor, admin: false };
      }
    });
    registerModelCatalogRoutes(app, {
      service: modelService,
      graphs: managementStores.modelGraphs,
      validateGrantSubject: async (actor, scope, subjectId) => {
        if (scope === 'tenant') return subjectId === actor.tenantId;
        if (scope !== 'user') return false;
        return (
          (
            await database.query(
              "SELECT 1 FROM identity_users WHERE id=? AND tenant_id=? AND status='active'",
              [subjectId, actor.tenantId]
            )
          ).rows.length > 0
        );
      },
      sourceAuthor: modelSourceAuthority.author,
      checkModel: async (actor, identifier, signal) => {
        const principal = { tenantId: actor.tenantId, userId: actor.userId! };
        if (identifier.startsWith('connected/')) {
          await connectedModels.completeText(principal, identifier, {
            instruction: 'Reply with OK only.',
            prompt: 'Check model availability.',
            signal
          });
          return;
        }
        if (!secrets) throw new Error('model_credentials_unavailable');
        const invoke = createGovernedAdHocModelCall({
          store: catalog,
          policy: new PersonalLocalModelAccessPolicy(catalog, async (who) => [who]),
          credentials: new ProviderCredentialResolver(await secrets.box()),
          ...(await localModelGovernance(database))
        });
        await invoke({
          ...principal,
          modelIdentifier: identifier,
          generate: {
            transcript: [{ role: 'user', content: 'Reply with OK only.' }],
            tools: [],
            stream: false,
            signal
          }
        });
      },
      revisions: localAgents?.models ?? null,
      connected: {
        list: (actor, operation) =>
          connectedModels.views({ tenantId: actor.tenantId, userId: actor.userId! }, operation),
        defaultView: (actor) => connectedModels.defaultView(actor, modelService, catalog),
        saveDefault: (actor, identifier) => connectedModels.saveDefault(actor, identifier, catalog)
      },
      resolveActor: async (request) => {
        const actor = request.localActor;
        if (!actor) throw new Error('Model catalog requires a local owner');
        const scope = managementRequestContext.getStore()?.scope;
        const permission = request.routeOptions.url?.startsWith('/api/v1/model-grants')
          ? 'model.grant'
          : 'model.manage';
        return {
          tenantId: actor.tenantId,
          userId: actor.userId,
          admin: !!scope && (await managementAuthority.permits(scope, permission))
        };
      }
    });
  } else {
    registerRuntimeModeRoutes(app, {
      resolveActor: (request) => request.localActor,
      resolveReadiness: () => nativeRuntimeModeReadiness(false)
    });
  }
  registerConnectorRoutes(app, {
    repositoryOAuth: { configs: loadRepositoryOAuthFile(config.repositoryOAuthFile) },
    connections,
    projects,
    resolveActor: (request) => request.localActor,
    readToken: readConnectionToken,
    // 新连接面（§6）接管 GET /api/v1/connections 并并入旧行。
    omitListRoute: true
  });
  // P1 production outbound enrollment (2026-10-18): the WRITE half of the
  // same durable registry the delegation dispatch reads. Session-gated by
  // app-core (no public exemption); the credential facts — generation,
  // expiry, target tenant — are the target's pairing answer, never the
  // caller's claims. A missing sealer surfaces here as the store's typed
  // OUTBOUND_SECRETS_UNAVAILABLE after a successful remote consume, reported
  // with `remoteConsumed: true` (see outbound-enrollment.ts).
  registerOutboundEnrollmentRoutes(app, {
    credentials: deviceTrust,
    localOrigin: config.identity.localOrigin!,
    ...(options.outboundEnrollment?.fetchImpl === undefined
      ? {}
      : { fetchImpl: options.outboundEnrollment.fetchImpl }),
    ...(options.outboundEnrollment?.timeoutMs === undefined
      ? {}
      : { timeoutMs: options.outboundEnrollment.timeoutMs })
  });
  companionGoalMigration = new LocalCompanionGoalMigration({
    db: database,
    sessions: sessions.store,
    settings: companionStore,
    links: new SqliteAccountConnections(database, outboundSealer),
    credentials: deviceTrust,
    assertIdle: async (actor, id) => {
      if (!runtime.context.personalLocalRuns)
        throw new CompanionResidencyError('companion_goal_unsettled');
      try {
        await runtime.context.personalLocalRuns.store.assertSessionAuthorityHandoffReady(
          actor.tenantId,
          id
        );
      } catch {
        throw new CompanionResidencyError('companion_goal_unsettled');
      }
    },
    capture: async (actor, id) => {
      const session = await sessions.store.getSession(actor, id);
      const members = await sessions.store.listMemberships(actor, id);
      const position = session && readingPositionOf(session, members, 'human', actor.userId);
      if (!position) throw new CompanionResidencyError('companion_goal_not_migratable');
      const snapshot = await sessionContext.buildSnapshot(actor, id, { position });
      const content = await sessionContentReferences(snapshot.sections, (attachment) =>
        sessionAttachments.metadata(actor, attachment)
      );
      if (content.contentRefs.length)
        throw new CompanionResidencyError('companion_goal_dependencies_unavailable');
      return content.sections.map((section) => `[${section.role}]\n${section.text}`).join('\n\n');
    },
    ...(options.outboundEnrollment?.fetchImpl
      ? { fetchImpl: options.outboundEnrollment.fetchImpl }
      : {})
  });
  await companionGoalMigration.initialize();
  registerLocalCompanionGoals(app, companionGoalMigration);
  registerLocalAccountConnection(app, {
    links: new SqliteAccountConnections(database, outboundSealer),
    credentials: deviceTrust,
    actor: (request) => request.localActor ?? null,
    coordinate: (work) => database.coordinate('account-connection', work),
    ...(options.outboundEnrollment?.fetchImpl
      ? { fetchImpl: options.outboundEnrollment.fetchImpl }
      : {})
  });
  registerDeviceDiscoveryRoutes(app, {
    actor: (request) => request.localActor ?? null,
    discovery: () => runtime.context.deviceDiscovery
  });
  if (runtime.context.peerConnections) {
    await runtime.context.plugin(
      createPeerConnectivityPlugin({
        links: new SqliteAccountConnections(database, outboundSealer),
        credentials: deviceTrust
      })
    );
  }
  registerPeerConnectionRoutes(app, {
    actor: (request) => request.localActor ?? null,
    token: (request) => readSessionToken(request.headers.cookie, config.identity.cookieName) ?? '',
    service: () => runtime.context.peerConnections?.service
  });
  registerLocalAccountResources(app, {
    links: new SqliteAccountConnections(database, outboundSealer),
    credentials: deviceTrust,
    actor: (request) => request.localActor ?? null,
    ...(options.outboundEnrollment?.fetchImpl
      ? { fetchImpl: options.outboundEnrollment.fetchImpl }
      : {})
  });
  // C-batch transport surface (§9.2): the local-default session cookie names
  registerSyncTransportRoutes(app, {
    service: syncRuntime.service,
    handoffStore: handoffs,
    status: syncRuntime.status,
    resolvePrincipal: (request) => {
      const actor = request.localActor;
      if (!actor) throw new Error('Sync transport reached without a local session');
      return {
        tenantId: actor.tenantId,
        principal: { type: 'user', id: actor.userId }
      };
    }
  });

  // EC-06a target side (§9.6): durable inbox over the owner database ('delegations'
  // SQLite domain v1 — initialize after the composition's sessions v2 DDL),
  // A04's facade above it, routes only when the host injected the real
  // execution port. The recovery pass converges crash windows; its errors are
  // logged and never take the host down.
  let delegationTarget: PersonalLocalRuntime['delegationTarget'];

  let delegationAuthorization: IdentityAuthorizationService | null = null;
  // A2 self-composition: an explicitly injected delegationTarget still wins
  // (scripted hosts, the composition contract's override face); the REAL
  // execution seam only fills the default when the run ledger is mounted.
  const delegationOptions =
    options.delegationTarget ??
    (options.admissionRuns === true && runtime.context.personalLocalRuns
      ? { execution: runtime.context.personalLocalRuns.execution }
      : undefined);
  if (delegationOptions) {
    delegationCommands = new SqliteDelegationCommands(database);
    await delegationCommands.initialize();
    const inbox = new SqliteDelegationInboxStore(database, {
      captureUnknownCancellations: Boolean(runtime.context.peerConnections),
      maxLiveOrders: 50
    });
    await inbox.initialize();
    // R16/R24 budget seam (A04 round 12): injected ledger wins; otherwise the
    // SQLite composition inserts A03's SqliteBudgetReservations over the SAME
    // owner database (its own 'resource-budgets' v1 domain, idempotent) —
    // never an adapter wrapper, the port is structural.
    let budget: DelegationBudgetLedgerPort;
    if (delegationOptions.budget) {
      budget = delegationOptions.budget;
    } else {
      const localBudget = new SqliteBudgetReservations(database);
      await localBudget.initialize();
      budget = localBudget;
    }
    if (runtime.context.peerConnections && runtime.context.personalLocalRuns) {
      const ledger = runtime.context.personalLocalRuns;
      peerDelegation = new LocalPeerDelegation({
        handoffs,
        peer: runtime.context.peerConnections.service,
        inbox,
        budget,
        base: delegationOptions.execution,
        runs: ledger.store,
        approvals: new SqliteRunToolApprovalPort(database),
        files: () => runtime.context.peerFiles?.service,
        continuation: async (actor, pairingId, reference, assert) => {
          const service = runtime.context.peerSync?.service;
          if (!service?.continuation) throw new Error('peer_material_pending');
          return service.continuation(actor.ownerId, pairingId, reference, assert);
        },
        capabilityAvailable: (id) =>
          [localTools, localMcp?.target, localData?.target, sandbox.target].some((t) =>
            t?.canExecute(id)
          ),
        readMaterial: async (actor, id, digest, assert) => {
          const validate = async () => {
            await assert();
            const metadata = await sessionAttachments.metadata(actor, id);
            if (metadata.digest !== digest) throw new Error('attachment_version_changed');
          };
          await validate();
          const attachment = await sessionAttachments.read(actor, id);
          const parser = attachmentParsing;
          const result = await prepareAttachmentInput({
            attachment,
            protocol: '',
            ...(parser
              ? {
                  understand: () =>
                    documentAccess(actor, 'read', validate, () =>
                      parser.understandAttachment(actor, id)
                    ),
                  extractText: () =>
                    documentAccess(actor, 'read', validate, () =>
                      parser.extractAttachmentText(actor, id)
                    )
                }
              : {})
          });
          if (result.contentDigest !== digest) throw new Error('attachment_version_changed');
          await validate();
          return result;
        },
        agent: () => ledger.agent(),
        convergeStop: async (id) => {
          await bridge?.orchestrator.cancelBridgedRun(id);
        },
        actor: async () => {
          const actor = await resolveActor();
          return actor?.ownerId ? { ...actor, ownerId: actor.ownerId } : null;
        },
        workspaceId: config.runtime.workspaceId,
        kick: (id) => {
          submissionWake.wake?.(id);
        },
        ...(delegationOptions.retentionMs === undefined
          ? {}
          : { retentionMs: delegationOptions.retentionMs })
      });
      const fiber = runtime.context.plugin(peerDelegation.plugin());
      await fiber;
      app.addHook('onClose', () => fiber.dispose());
    }
    const service =
      peerDelegation?.service ??
      new RemoteDelegationService({
        inbox,
        execution: delegationOptions.execution,
        budget,
        ...(delegationOptions.retentionMs === undefined
          ? {}
          : { retentionMs: delegationOptions.retentionMs })
      });
    // 06b/R21 usage ledger + conservative-settlement reconciler, and the
    // initiator-side recovery over the SAME budget instance. Composed here so
    // the initiator slice (resolver + lazy initiator, below) reuses exactly
    // this recovery — no second ledger gets minted beside it. The 'delegations'
    // domain migrates strictly +1, so the outbox v2 store initializes between
    // the inbox (v1, above) and the usage ledger (v3).
    const outbox = new SqliteDelegationOutboxStore(database);
    delegationOutbox = outbox;
    await outbox.initialize();
    const usage = new SqliteDelegationUsageStore(database);
    await usage.initialize();
    const budgetRecovery = new DelegationBudgetRecovery({
      budget,
      reconciler: new DelegationBudgetReconciler({ usage })
    });
    // A04 request 17 (R21 账单桥): the billing composition over exactly
    // these stores — one wrap (threaded into the model target above), one
    // terminal true-up beat. The run-ledger read rides the SAME ledger the
    // admission mounted; an injected-target A1 host keeps the honest no-op
    // (getRun answers null forever, nothing is ever billed or released).
    delegationBilling.billing = createPersonalLocalDelegationBilling({
      inbox,
      usage,
      budget,
      budgetRecovery,
      runs:
        runtime.context.personalLocalRuns === undefined
          ? { getRun: async () => null }
          : {
              getRun: (runId) => runtime.context.personalLocalRuns!.store.getRun(runId),
              findDelegatedRun: (tenantId, key) =>
                runtime.context.personalLocalRuns!.store.getRunByIdempotency(
                  { tenantId, workspaceId: config.runtime.workspaceId },
                  key
                )
            },
      catalog: () => catalogServices.get()?.catalog ?? null,
      onError: (message) => app.log.warn(message)
    });
    // 03b device-credential judge (§9.6 amendment): the SAME identity owner
    // answers "which tenant does this credential speak for, and may it work
    // here" — resolve credential → owner user → workspace.access verdict
    // (A02's DeviceSubjectAuthorizer over the seeded directory; B0 member
    // baseline). Denials stay typed all the way to the route's 403.
    const deviceCredentials = await SqliteDeviceAuthorizationStore.open(database);
    const directoryUsers = await SqliteIdentityStore.open(database);
    const authorization = new IdentityAuthorizationService({
      operationProfile: 'use-only',
      users: directoryUsers,
      directory: new SqliteRoleDirectoryStore(database),
      transactor: new SqliteIdentityTransactor(database),
      audit: new SqliteIdentityAuditWriter()
    });
    delegationAuthorization = authorization;
    const deviceSubjects = new DeviceSubjectAuthorizer({
      devices: deviceCredentials,
      authorization
    });
    registerDelegationTransportRoutes(app, {
      service,
      deviceSubjects: {
        judge: async ({ deviceKey, tenantId }) => {
          const principal = await deviceCredentials.resolveDevicePrincipal({ deviceKey });
          if (!principal) return { allowed: false, reason: 'unknown_credential' };
          if (!principal.ownerUserId) return { allowed: false, reason: 'no_owner_user' };
          const owner = await directoryUsers.getUser(principal.ownerUserId);
          if (!owner) return { allowed: false, reason: 'no_owner_user' };
          const scopeTenantId = tenantId ?? owner.tenantId;
          const decision = await deviceSubjects.authorize({
            deviceKey,
            scope: { kind: 'tenant', tenantId: scopeTenantId },
            permission: 'workspace.access'
          });
          return decision.allowed
            ? { allowed: true, reason: 'allowed', tenantId: scopeTenantId }
            : { allowed: false, reason: decision.reason };
        }
      },
      resolvePrincipal: (request) => {
        const actor = request.localActor;
        if (!actor) throw new Error('Delegation transport reached without a local session');
        return { tenantId: actor.tenantId };
      }
    });
    // A05 read-only view faces (§9.2): the joined delegation rows (sessions
    // record + initiator-side outbox facts, null where no outbox row exists)
    // and the per-reference budget summary — display facts only; this route
    // pair derives nothing, holds no second state and cannot release or
    // reserve anything. Mounted inside the delegation composition because
    // its stores live here (outbox/usage above, the sessions-domain
    // delegation store from the composition context).
    registerDelegationViewRoutes(app, {
      readDeps: {
        delegations: sessions.delegations,
        outbox
      },
      usage,
      resolvePrincipal: (request) => {
        const actor = request.localActor;
        if (!actor) throw new Error('Delegation view reached without a local session');
        return { tenantId: actor.tenantId };
      }
    });
    // Initiator slice (A04 request 13 second half): the durable delegation
    // initiator over the SAME outbox this block owns — one per-scope seq
    // allocator, one order ledger, and the two-beat recovery below is its
    // crash window's convergence (no second ledger minted beside them).
    // Routing is the injected directory consulted per dispatch; absent ⇒ the
    // host's OWN real directory below. The initiator itself composes lazily:
    // initiatorScope labels THIS node inside the tenant (`local:<tenantId>`),
    // and the singleton tenant exists only after first bootstrap.
    //
    // The real directory (A04 request 13 second half, the A02 endpoint
    // registry consumed): `device:<id>` resolves through DeviceEndpointPort
    // over the SAME deviceTrust this host already opened — endpointOf's
    // total null contract (unpaired, blocked, every credential generation
    // past its offline hard deadline) IS the unrouted verdict, never a guess
    // — and the tenant is this host's singleton tenant, because the registry
    // lives on this owner DB so every device it knows belongs to it.
    // `cloud:<tenantId>` resolves to the configured cloud origin
    // (infrastructure YAML only, never a business credential); absent config
    // ⇒ honestly unrouted. `local:<tenantId>` is never an HTTP hop — the
    // target is a local owner like this one — so it answers unrouted and R01
    // reconcile holds the durable facts. Credentials (03b, user inspection
    // 2026-10-18): the injected `credentials` source rides every routed
    // endpoint live per call — an enrolled key attaches the Bearer the
    // target's deviceSubjects judge is the sole authority over; a scope
    // without an enrollment refuses locally with the typed
    // `delegation_credential_unavailable` instead of a doomed wire round
    // trip. The durable source of that enrollment is now the SAME deviceTrust
    // store this host already opened (A02's 03b slice implements
    // OutboundCredentialPort): its three-answer read feeds every routed scope
    // live per call, and its endpoint face feeds cloud-scope routing — one
    // per-target record, two read faces, never a second registry. An injected
    // source (E-OCRED lane tests) overrides per seam, never both halves of
    // the durable row.
    const targetDirectory: DelegationTargetDirectory =
      options.delegationInitiator?.directory ??
      createHostDelegationDirectory({
        endpoints: deviceTrust,
        resolveTenant: async () => (await actorResolution.resolve())?.tenantId ?? null,
        ...(config.personal?.cloudOrigin === undefined
          ? {}
          : { cloudOrigin: config.personal.cloudOrigin }),
        ...(options.delegationInitiator?.credentials === undefined
          ? {
              credentials: {
                // Direct pass-through: the store's ok answer already carries
                // deviceKey, its unavailable answer is the expired-deadline
                // refusal judged on floored time inside the store, and null
                // (nothing registered toward this target) maps to the typed
                // local refusal in the factory below.
                credentialFor: async (targetScope: string) => {
                  try {
                    return await deviceTrust.outboundCredentialOf(targetScope);
                  } catch (error) {
                    // A sealed row that cannot be opened (no vault, legacy
                    // plaintext, tampered ciphertext) is an UNUSABLE
                    // enrollment, not a routing gap: answer `unavailable`
                    // with the typed code so the transport refuses locally
                    // as `delegation_credential_unavailable` — never
                    // 'unreachable', never a keyless request. Unexpected
                    // failures still propagate.
                    if (error instanceof DeviceTrustError)
                      return { kind: 'unavailable' as const, reason: error.code };
                    throw error;
                  }
                }
              }
            }
          : { credentials: options.delegationInitiator.credentials }),
        ...(options.delegationInitiator?.enrollmentEndpoints === undefined
          ? {
              enrollmentEndpoints: {
                endpointFor: (targetScope: string) => deviceTrust.endpointFor(targetScope)
              }
            }
          : { enrollmentEndpoints: options.delegationInitiator.enrollmentEndpoints })
      });
    const defaultTransportResolver = createDelegationTargetResolver(targetDirectory, {
      resolveSourceTenant: async () => (await actorResolution.resolve())?.tenantId ?? null,
      ...(options.delegationInitiator?.fetchImpl === undefined
        ? {}
        : { fetchImpl: options.delegationInitiator.fetchImpl }),
      ...(options.delegationInitiator?.timeoutMs === undefined
        ? {}
        : { timeoutMs: options.delegationInitiator.timeoutMs })
    });
    const transportResolver =
      peerDelegation?.resolver(defaultTransportResolver) ?? defaultTransportResolver;
    let initiatorMemo: NonNullable<
      Awaited<ReturnType<NonNullable<PersonalLocalRuntime['delegationInitiator']>>>
    > | null = null;
    const resolveDelegationInitiator = async () => {
      if (initiatorMemo) return initiatorMemo;
      const actor = await resolveActor();
      if (!actor) return null;
      const initiatorScope = `local:${actor.tenantId}`;
      initiatorMemo = {
        initiator: new RemoteDelegationInitiator({
          delegations: sessions.delegations,
          outbox,
          transport: transportResolver,
          initiatorScope,
          ...(options.delegationInitiator?.renewalPolicy === undefined
            ? {}
            : { renewalPolicy: options.delegationInitiator.renewalPolicy }),
          // W5-RECONCILE durable "why" (gate 附则 #7-E, option B): the driver
          // below appends ONE notice per (order, reason) to the session's OWN
          // event stream. `appendEvents` is idempotent per (source.kind,
          // source.eventId), so a repeated pass — or a restart — converges on
          // the already-recorded row instead of growing the log. A sink
          // failure is swallowed by design (the row outcome is the truth):
          // `reconcile()` still returns the typed outcome, and a missing sink
          // never rewrites a refusal into a fabricated fact.
          reconcileFailures: async (record) => {
            await sessions.store.appendEvents({ tenantId: actor.tenantId }, record.sessionId, [
              {
                eventId: record.eventId,
                type:
                  record.outcome === 'refused'
                    ? 'delegation.reconcile_refused'
                    : 'delegation.reconcile_local_failure',
                source: { kind: 'delegation', id: record.orderKey, eventId: record.eventId },
                actor: { type: 'service', id: 'delegation' },
                // One stable timeline row per recorded reason (projection
                // folds an unmapped type as `notice`). Child work never
                // writes main history, so this notice is the only line a
                // refused remote order contributes.
                itemId: `notice:${record.eventId}`,
                audience: 'members',
                payload: {
                  orderKey: record.orderKey,
                  targetScope: record.targetScope,
                  outcome: record.outcome,
                  reason: record.reason,
                  observedAt: record.observedAt
                },
                occurredAt: new Date(record.observedAt)
              }
            ]);
          },
          // F-A residual 2, option (c) (A01 ruling 2026-10-18): a pending
          // order stuck under a DETERMINISTIC refusal past the grace window
          // records ONE durable stall notice per episode. The eventId embeds
          // the episode's `firstRefusedAt`, so the probe window's forget step
          // never mints a second row for the same stall, and `appendEvents`'
          // per-(source.kind, source.eventId) idempotency absorbs restarts.
          // A sink failure is swallowed by the driver (the row outcome is the
          // truth, `still_pending` stands).
          pendingStalls: async (record) => {
            await sessions.store.appendEvents({ tenantId: actor.tenantId }, record.sessionId, [
              {
                eventId: record.eventId,
                type: 'delegation.pending_stall',
                source: { kind: 'delegation', id: record.orderKey, eventId: record.eventId },
                actor: { type: 'service', id: 'delegation' },
                itemId: `notice:${record.eventId}`,
                audience: 'members',
                payload: {
                  orderKey: record.orderKey,
                  targetScope: record.targetScope,
                  reason: record.reason,
                  firstRefusedAt: record.firstRefusedAt,
                  observedAt: record.observedAt,
                  attempts: record.attempts
                },
                occurredAt: new Date(record.observedAt)
              }
            ]);
          }
        }),
        initiatorScope,
        tenantId: actor.tenantId
      };
      return initiatorMemo;
    };
    // A04 request (W5-N2/W5-RECONCILE): `.reconcile(` had NO production
    // caller — the initiator was built and exposed but never driven, so an
    // order sent durably and not yet admitted stayed pending forever. One
    // pass per beat, on the SAME single recovery timer.
    //
    // F-B (round 58, A01 ruling): the enumeration reads the delegations
    // store's outbound scan — sessions holding delegations THIS node sent
    // (non-local execution scope, state pending/dispatched) — never the
    // `listOpenDelegations` read seam. That seam is tenant-wide and serves
    // the A05 views; it neither filters by execution scope nor pages, so
    // using it here enumerated local sessions (whose rows reconcile then
    // skipped) and could starve newer ones behind older history. The scan is
    // keyset-paged by session id: one bounded page per beat, the cursor
    // advances while pages are full and restarts from the head on a short
    // page, so every outbound session is eventually visited without ever
    // loading the whole set. A per-session throw is isolated to that session
    // (the durable sink above still records per-row outcomes); the outbox is
    // per-node, so this pass can never drive another host's orders, and the
    // store's own seq locks keep concurrent passes convergent.
    //
    // The initiator memo below is built for THIS host's singleton tenant, so
    // only rows of that tenant are driven. (The scan itself is not
    // tenant-keyed; a multi-tenant host would need a tenant-scoped scan
    // rather than reaching across scopes here.)
    let outboundScanCursor: string | undefined;
    const RECONCILE_SESSION_PAGE = 50;
    const RECONCILE_ORDER_LIMIT = 50;
    const reconcileRemoteOrders = async (tenantId: string): Promise<void> => {
      const resolved = await resolveDelegationInitiator();
      if (!resolved) return;
      const page = await sessions.delegations.scanSessionsWithOutboundDelegations(
        RECONCILE_SESSION_PAGE,
        outboundScanCursor
      );
      outboundScanCursor =
        page.length === RECONCILE_SESSION_PAGE ? page[page.length - 1]!.sessionId : undefined;
      for (const target of page) {
        if (target.tenantId !== tenantId) continue;
        try {
          await resolved.initiator.reconcile({ tenantId }, target.sessionId, RECONCILE_ORDER_LIMIT);
        } catch (error) {
          // One session's store/transport failure must not stop the beat for
          // its siblings; the next pass retries it from the same enumeration.
          app.log.warn(
            { sessionId: target.sessionId, err: error },
            'delegation reconcile pass failed for one session'
          );
        }
      }
    };
    let recoveryTimer: ReturnType<typeof setInterval> | null = null;
    let recoveryPass: Promise<unknown> | undefined;
    app.addHook('onClose', async () => {
      if (recoveryTimer) clearInterval(recoveryTimer);
      await recoveryPass;
    });
    const recoveryIntervalMs =
      delegationOptions.recoveryIntervalMs ?? (peerDelegation ? 1000 : undefined);
    if (recoveryIntervalMs !== undefined) {
      recoveryTimer = setInterval(() => {
        if (recoveryPass) return;
        // The passes are scoped to THIS host's singleton tenant — resolved,
        // not assumed; before first bootstrap there is no tenant and nothing
        // to do. fenceAndRecover (R09 old-owner convergence) is the second
        // beat uses the original handoff records and paired device identity.
        // A sealed source never resumes merely because its transport recovered.
        recoveryPass = resolveActor()
          .then(async (actor) => {
            if (!actor) return;
            await service.recover(actor.tenantId, 50);
            await service.fenceAndRecover(actor.tenantId, 50);
            // A04 request 17: the terminal true-up rides the same beat —
            // pending reservations whose runs ended settle with their real
            // (or conservatively full) totals on every pass.
            await delegationBilling.billing!.convergeBudgetActuals(actor.tenantId);
            // W5-N2/W5-RECONCILE: converge orders this host SENT that the
            // target has not admitted yet (R01-safe re-send by the same key
            // and digest). Last on the beat so a transport stall can never
            // delay the target-side recover/fence passes above.
            await reconcileRemoteOrders(actor.tenantId);
          })
          .catch((error) => app.log.warn(error, 'delegation recovery pass failed'))
          .finally(() => {
            recoveryPass = undefined;
          });
      }, recoveryIntervalMs);
      recoveryTimer.unref?.();
    }
    // A04 request 17: one true-up pass at boot, independent of the timer —
    // a restart holding a terminal run with a still-pending reservation
    // converges immediately instead of waiting the first interval. Only the
    // billing pass (recover stays on its designed timer); pre-bootstrap
    // there is no actor yet, and the pass is the same honest no-op.
    // W5-RECONCILE rides the same startup beat for the SENT side: a restart
    // re-drives orders that were never admitted instead of leaving them
    // pending until the first interval.
    void resolveActor()
      .then(async (actor) => {
        if (!actor) return;
        await delegationBilling.billing!.convergeBudgetActuals(actor.tenantId);
        await reconcileRemoteOrders(actor.tenantId);
      })
      .catch((error) => app.log.warn(error, 'delegation startup pass failed'));
    delegationTarget = {
      service,
      inbox,
      budget,
      budgetRecovery,
      stopRecovery() {
        if (recoveryTimer) clearInterval(recoveryTimer);
        recoveryTimer = null;
      }
    };
    delegationInitiator = resolveDelegationInitiator;
  }

  // Listener port (A05 desktop startup protocol, frozen 2026-10-18): the host
  // allocates a loopback port, writes it into the config as BOTH
  // server.port and identity.localOrigin (same value), and probes
  // /health/ready on it. The local entry honors an EXPLICIT origin port
  // only — an origin without a port (or none at all) keeps the historical
  // ephemeral bind, because the schema's server.port default (4310) is the
  // CLOUD gateway's port and a bare local host must never squat it.
  const originPort = (() => {
    const origin = config.identity?.localOrigin;
    if (!origin) return 0;
    const parsed = URL.parse(origin);
    if (!parsed) throw new Error('Invalid local origin URL');
    return parsed.port === '' ? 0 : Number(parsed.port);
  })();
  if (originPort !== 0 && config.server?.port !== undefined && config.server.port !== originPort) {
    await app.close();
    throw new Error(
      `local_origin_port_mismatch: identity.localOrigin port ${originPort} and server.port ${config.server.port} disagree — the local host refuses to serve one origin while advertising another`
    );
  }
  await app.listen({ host: '127.0.0.1', port: originPort });
  const address = app.server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  if (originPort !== 0 && port !== originPort) {
    // Belt-and-braces: listen() either binds the exact requested port or
    // throws — anything else here means the socket layer lied to us.
    await app.close();
    throw new Error(
      `local_origin_port_mismatch: bound port ${port} differs from the configured origin port ${originPort}`
    );
  }
  app.log.info({ port, dataRoot: layout.root }, 'personal-local runtime listening');

  let closing: Promise<void> | undefined;
  return {
    issueLocalBootstrapProof: (purpose) => bootstrapProofs.issue(purpose),
    app,
    runtime,
    layout,
    owners,
    publications,
    sync: syncRuntime.service,
    syncStatus: syncRuntime.status,
    claims,
    ...(runtime.context.personalLocalRuns === undefined
      ? {}
      : { runs: runtime.context.personalLocalRuns }),
    ...(bridge === undefined ? {} : { bridge }),
    materials,
    maintenance,
    ...(hostKey === null ? {} : { hostKey }),
    ...(secrets === null ? {} : { secrets }),
    ...(hostIdentity === null ? {} : { hostIdentity }),
    ...(delegationTarget === undefined ? {} : { delegationTarget }),
    ...(delegationInitiator === undefined ? {} : { delegationInitiator }),
    port,
    close() {
      closing ??= (async () => {
        // Pump first: stop claiming new dispatch passes and wait out the one
        // in flight before anything else closes (a pass already talking to a
        // model settles into the durable ledger either way). The session loop
        // stops on the same discipline — its schedule phase claims queued
        // inputs, so it stands down before HTTP closes. Then HTTP (stopping
        // the recovery timer with it), composition second, harness bootstrap
        // LAST (B01 order). The delegation authorization gate closes only
        // after the app stopped admitting requests, then drains the
        // judgments already in flight.
        if (executionPump !== undefined) await executionPump.stop();
        if (sessionLoop !== undefined) await sessionLoop.stop();
        delegationTarget?.stopRecovery();
        // The sweep writes through the owner database, so it stands down
        // before the runtime closes it — a pass in flight is waited out, and
        // its half-written pair can never outlive the process.
        await maintenance.stop();
        await app.close();
        if (delegationAuthorization !== null) {
          delegationAuthorization.close();
          await delegationAuthorization.drain();
        }
        // Bridge disposal between HTTP and the composition (B01 order): the
        // orchestrator waits out in-flight starts, disposes bridged runs and
        // detaches the generation's durable-dispatch listener (R01.5) — all
        // BEFORE the harness bootstrap closes last. The router itself holds
        // no resources; the hub is plain in-memory state.
        if (bridge !== undefined) await bridge.orchestrator.dispose();
        await runtime.close();
        // Host vault channel LAST: composition and harness close first (B01
        // order), then the UDS channel to the desktop supervisor goes away —
        // nothing below it can still need a key.
        if (hostKey !== null) await hostKey.close().catch(() => undefined);
      })();
      return closing;
    }
  };
}

/**
 * Process entry: `node dist/local-entry.js [--config file]
 * [--host-control <sock> --host-control-handshake <nonce>]` (A05 desktop
 * protocol). The host-control pair is all-or-nothing: a lone flag throws the
 * typed incomplete error, and a configured-but-broken vault aborts startup
 * inside startPersonalLocal — this entry never runs a desktop host that
 * pretends its secrets exist.
 */
export async function main(args: readonly string[] = process.argv.slice(2)): Promise<void> {
  const config = await loadConfig(configPath([...args]));
  const hostKey = createHostKeyProviderFromArgv([...args]);
  // A05 Finding F channel (2026-10-18): the product entry opts into the run
  // ledger through CONFIG, keeping the frozen argv untouched. Programmatic
  // callers stay on the explicit startPersonalLocal option as their own
  // authority and never read this field; absent keeps A1 exactly as before.
  const local = await startPersonalLocal(config, {
    ...(hostKey === null ? {} : { hostKey }),
    admissionRuns: config.personal?.admissionRuns ?? false
  });
  // The OS-created parent/child channel is independent of the public loopback
  // listener. A backend restart starts with an empty proof pool.
  const onParentMessage = (message: unknown) => {
    if (
      !message ||
      typeof message !== 'object' ||
      !('type' in message) ||
      message.type !== 'local-bootstrap' ||
      !('purpose' in message) ||
      message.purpose !== 'desktop-session' ||
      !('id' in message) ||
      typeof message.id !== 'number' ||
      !Number.isSafeInteger(message.id)
    )
      return;
    let proof: string | null = null;
    try {
      proof = local.issueLocalBootstrapProof(message.purpose);
    } catch {
      // Saturation fails closed. Never log the IPC envelope or its proof.
    }
    if (process.connected)
      process.send?.({ type: 'local-bootstrap', id: message.id, proof }, () => {});
  };
  if (process.connected) process.on('message', onParentMessage);
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
    process.off('disconnect', onParentDisconnect);
    process.off('message', onParentMessage);
    void local
      .close()
      .catch((error) => {
        console.error('[personal-local] shutdown failed', error);
        process.exitCode = 1;
      })
      .finally(() => {
        if (process.connected) process.disconnect();
        process.stdout.write(`${signal} shutdown complete\n`);
      });
  };
  const onSigint = () => shutdown('SIGINT');
  const onSigterm = () => shutdown('SIGTERM');
  const onParentDisconnect = () => shutdown('parent-disconnect');
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);
  if (process.connected) process.once('disconnect', onParentDisconnect);
}

// Execute only when run directly (Electron Main / CLI), never on import.
if (process.argv[1] && fileURLToPath(import.meta.url) === resolvePath(process.argv[1])) {
  void main().catch((error) => {
    console.error('[personal-local] startup failed', error);
    process.exit(1);
  });
}
import { registerLocalAccountConnection } from './local-account-connection.js';
import { registerLocalAccountResources } from './local-account-resources.js';
import { registerDeviceDiscoveryRoutes } from './device-discovery.js';
import { createPeerFilesPlugin } from '@keeco/plugins/builtin/project-files';
import { registerPeerConnectionRoutes } from './peer-connections.js';
import { SqlitePeerTrustStore } from '@keeco/identity';
import { SqliteAccountConnections } from '@keeco/identity';
import { loadRepositoryOAuthFile } from './repository-authorization.js';
