export * from './adapters.js';
export * from './connector-target.js';
export * from './http-request-connector.js';
export * from './agent-memory-context.js';
export * from './project-context.js';
export * from './project-file-tools.js';
export * from './project-workspace.js';
export { ProjectSandboxError } from './project-sandbox.js';
export * from './project-process-tools.js';
export * from './project-tools.js';
export * from './session-continuation-tools.js';
export * from './session-automation-tools.js';
export * from './automation-creator-tools.js';
export * from './core-memory-evidence.js';
export * from './core-memory-input.js';
export * from './task-working-context.js';
export * from './task-continuation-context.js';
export * from './agent-run-plugin.js';
export * from './native-agent-tools.js';
export * from './worker.js';
export * from './model-governance.js';
export * from './model-operation-governance.js';
export * from './model-media.js';
export * from './attachment-understanding.js';
export * from './session-attachment-reader.js';
export * from './session-model-operations.js';
export * from './office.js';
export * from './collaboration-office.js';
export * from './session-approval-policy.js';
export * from './document-attachments.js';
export * from './candidate-resolution.js';
export * from './automation.js';
export { PgCollaborationObservations } from './collaboration-observations.js';
export { PgCollaborationResources, DocumentResourceSources } from './collaboration-resources.js';
export { PgCollaborationResourceProjection } from './collaboration-resource-projection.js';
// US11 slice (c): frozen legacy-boundary vocabulary and the read-only
// historical reader that replaced the retired aggregate's write authority.
export * from './collaboration-legacy-vocabulary.js';
export {
  PgCollaborationLegacyReader,
  type LegacyParticipantSubset
} from './collaboration-legacy-reader.js';
// US11 slice (d): the frozen catalog service class (the vocabulary module owns
// the structural interface of the same original name).
export { LegacyCollaborationResourceService } from './collaboration-legacy-resource-service.js';
export * from './execution-plugin-scope.js';

export * from './budget-plugin.js';

// Unified session integration (US04): convergence pass + pump lane over the
// existing ledgers — no new authority.
export * from './session-advance.js';
export * from './session-messages.js';
export * from './session-evidence.js';
export * from './office-history-context.js';
export * from './office-run-evidence.js';
export * from './office-working-context.js';
export * from './office-history-resources.js';
export * from './office-current-run-context.js';
export * from './office-combined-context.js';
export * from './session-title-generation.js';
export * from './session-resource-context.js';
export * from './session-artifacts.js';
export * from './session-scheduler.js';
export * from './session-resource-authority.js';
export * from './session-run-port.js';
export * from './session-auto-compaction.js';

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

export * from './creator-tools.js';
export * from './creator-candidate-tests.js';

export * from './creator-platform.js';
export * from './creator-code.js';
export * from './optimization-platform.js';
export * from './optimization-tools.js';
export * from './optimization-code.js';
export * from './personal-companion-context.js';

export { memoryWriteContributor } from './memory-write-context.js';
export * from './research-tools.js';
export * from './research-report.js';
