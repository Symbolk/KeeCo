export * from './connector-interactions.js';
export * from './connector-preparation.js';
export * from './adapters.js';
export * from './connector-target.js';
export * from './connector-run-authority.js';
export * from './project-context.js';
export * from './project-file-tools.js';
export * from './project-file-tools-pg.js';
export * from './project-workspace.js';
export { ProjectSandboxError } from './project-sandbox.js';
export * from './project-process-tools.js';
export * from './local-code-sandbox.js';
export * from './project-shell.js';
export type {
  LocalSandboxReadiness,
  LocalSandboxReadinessOwner
} from './local-sandbox-readiness.js';
export { createNpmDependencyRuntime } from './project-npm-download.js';
export {
  createNpmDependencySnapshot,
  type NpmDependencySnapshot,
  type NpmDependencyArchive
} from './project-npm-dependencies.js';
export * from './project-tools.js';
export * from './session-continuation-tools.js';
export * from './session-meeting-evidence.js';
export * from './current-location-context.js';
export * from './core-memory-evidence.js';
export * from './core-memory-input.js';
export {
  authorizeSessionEvidenceCopy,
  authorizeSessionMaintenanceEvidenceCopy,
  sessionEvidenceReceiptValue,
  sessionEvidenceMatchesReceipt,
  type SessionEvidenceLineagePorts
} from './memory-evidence-lineage.js';
export * from './task-working-context.js';
export * from './task-continuation-context.js';
export * from './agent-run-plugin.js';
export * from './native-agent-tools.js';
export { defineNativeTargetToolDefinitions } from './harness/native-tool-bridge.js';
export * from './worker.js';
export * from './model-governance.js';
// Phase 5d: the Node-free device-authorization flow core shared by the
// desktop Fastify registrar and the mobile trusted host (one owner).
export * from './device-authorization.js';
export * from './personal-local-execution.js';
// A04 二十二轮: personal-local session lane — submission resolver over the
// host's own facts + the scheduler-driven loop behind the same pump.
export * from './personal-local-session-execution.js';
// A04 E 批: personal-local harness bridge router — the API's inline run-routing
// shape collected as the third derivation (claim/deliver/settle + adoption).
export * from './personal-local-bridge.js';
export * from './model-operation-governance.js';
export * from './model-media.js';
export * from './attachment-understanding.js';
export * from './session-attachment-reader.js';
export * from './session-model-operations.js';
export * from './model-selection-port.js';
export * from './model-routing.js';
export * from './collaboration-office.js';
export { documentReviewScope } from './session-document-context.js';
export * from './session-approval-policy.js';
export * from './harness/approval.js';
export * from './document-attachments.js';
export * from './candidate-resolution.js';
export * from './automation.js';
export * from './automation-sqlite.js';
export { PgHistoricalRunContexts } from './historical-run-contexts.js';
export * from './execution-plugin-scope.js';

export * from './budget-plugin.js';

// Unified session integration (US04): convergence pass + pump lane over the
// existing ledgers — no new authority.
export * from './session-advance.js';
export * from './session-decisions.js';
// A04 T11: SQLite RunFactsPort (personal-local profile); SkillMetadataPort /
// PgPoolLike / createPgSkillMetadataSource flow through session-advance above.
export * from './session-run-facts-sqlite.js';
// A04 exit facts (CloudExitService composition, §10): live/declared run counts
// over RunStore.countActiveRunsBySession — read-only facts, never an authority.
export * from './session-exit-facts.js';
export * from './session-messages.js';
export * from './session-messages-sqlite.js';
export * from './session-evidence.js';
export * from './session-maintenance-evidence.js';
export * from './office-history-context.js';
export type { OfficeCatalogHistoryReader } from './office-preference-history.js';
export * from './office-history-input.js';
export * from './office-history-evidence.js';
export * from './domain-history-evidence.js';
export * from './office-run-evidence.js';
export * from './office-working-context.js';
export * from './office-history-resources.js';
export * from './office-current-run-context.js';
export * from './office-combined-context.js';
export * from './session-result-history.js';
export * from './session-title-generation.js';
export * from './session-resource-context.js';
export * from './session-artifacts.js';
export * from './session-scheduler.js';
export * from './session-capability-gate.js';
export * from './session-resource-authority.js';
export * from './session-run-port.js';
export * from './session-auto-compaction.js';
export * from './harness/run-compaction.js';
export * from './harness/runtime-diagnostics.js';

// Unified DSH harness bridges (C04-C10): governed LLM adapter, native tool
// definitions, trusted invocation binding, prompt contributors, agent loop.
export * from './harness/index.js';
export { sanitizeSnapshot } from '@keeco/harness';

export { createSessionAgentResolver } from './session-agent-resolver.js';
export * from './scoped-memory-authority.js';
export * from './core-memory-provider.js';
export * from './scoped-memory-lineage.js';

export {
  AgentSessionDebugAuthority,
  DEBUG_SNAPSHOT_ADMISSION_WINDOW_MS,
  type AgentSessionDebugPluginResolutionPort,
  type AgentSessionDebugPluginSelection,
  type AgentSessionDebugWorkflowPort
} from './agent-session-debug.js';

export * from './sandbox-plugin.js';

export * from './creator-candidate-tests.js';

export * from './creator-platform.js';
export * from './creator-code.js';
export * from './optimization-platform.js';
export * from './optimization-code.js';
export * from './personal-companion-context.js';

export { createSkillEvaluationComposition } from './skill-evaluation.js';

export * from './session-entry.js';
export * from './capability-permissions.js';
export * from './capability-policy-evidence.js';

export * from './system-capability-catalog.js';
export * from './builtin-mcp.js';

export {
  capabilityPlugins,
  builtinCapabilityProvider,
  type CapabilityPlugin
} from './capability-plugins.js';

export * from './capability-permissions-sqlite.js';
export * from './session-steer.js';

export * from './coding-current-run-context.js';

export * from './goal-model-budget.js';
export * from './goal-completion-preflight.js';
export * from './repository-git-runtime.js';
export * from './repository-clone-runtime.js';
export * from './repository-clone-store.js';
export * from './repository-clones.js';
export * from './repository-clone-import.js';
export * from './project-repositories.js';

export * from './authoring-execution.js';
export * from './authoring-coding.js';
export * from './authoring-interaction.js';

export * from './authoring-plugins.js';
export * from './memory-call-records.js';
export { createMeetingTaskPort } from './meeting-task.js';
export { hydrateSessionItems, type HydrationSources } from './session-item-hydration.js';

export * from './harness/workflow-execution-store.js';
export * from './harness/workflow-execution-pg.js';
export * from './harness/workflow-execution-sqlite.js';

export * from './harness/workflow-graph-artifacts.js';
export * from './harness/workflow-interaction-store.js';
export * from './harness/workflow-interactions-pg.js';
export * from './harness/workflow-interactions-sqlite.js';
export { StoredWorkflowInteractions } from './harness/workflow-interactions.js';

export {
  createSqliteSessionOfficeAuthorizer,
  localSessionOfficeTool
} from './sqlite-session-office.js';
export * from './agent-creation-provenance.js';
export * from './creator-creation.js';
export * from './creator-native-provenance.js';

export {
  SqliteApplicationPermissionDeclarations,
  type ApplicationCallDeclaration,
  type ApplicationPermissionScope,
  type ApplicationInstallationPredicates
} from './application-permission-declarations.js';
export { SqliteApplicationInvocation } from './application-invocation.js';
export {
  applicationDomain,
  applicationDomains,
  applicationPolicyCapability,
  applicationCallDependencies,
  type ApplicationPermissionPort,
  type ApplicationDependencyParent,
  type ApplicationMaintenanceDependencyParent,
  type ApplicationDependencyResolution,
  type ApplicationHistoricalDependencyResolution,
  type ApplicationDependencyResolver
} from './application-permission-port.js';

export { webTodoRuntime } from './web-todos.js';
export { createGovernedVideoGateway } from './model-video-governance.js';
