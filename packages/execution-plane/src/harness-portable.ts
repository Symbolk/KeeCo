/** Shared loop orchestration with host-provided facilities and preinstalled tools. */
export { AgentRunOrchestrator } from './harness/run-orchestrator.js';
export { createPersonalLocalBridgedRunRouter } from './personal-local-bridge.js';
export { GovernedLlmAdapter } from './harness/models.js';
export {
  catalogInvocationResolver,
  catalogRouteId,
  boundModelToAgentOptions
} from './harness/catalog-routes.js';
export { defineNativeToolDefinitions } from './harness/native-tool-bridge.js';
export { nativeSessionHistoryContext } from './harness/context.js';
export { nativeCurrentRunContext } from './harness/current-context.js';
export { createRunToolApprovalPolicyCore } from './harness/approval-core.js';
export { recordSessionDecisions } from './session-decisions.js';

export { createSessionSteerDelivery } from './session-steer.js';

export {
  CapabilityPermissions,
  SYSTEM_PERMISSION_KEY,
  permissionDigest,
  permissionSource
} from './capability-permissions-core.js';
export { SqliteCapabilityPermissionStorage } from './capability-permissions-sqlite.js';
export { SystemCapabilityCatalog } from './system-capability-catalog.js';
export { withCapabilityApprovalPolicy } from './capability-approval-policy.js';
export { nativeReferenceRequest, registerReferenceComposer } from './harness/context.js';
export { createSqliteLedgerNativeRunResolver } from './harness/native-tool-bridge.js';

export { SqliteApplicationPermissionDeclarations } from './application-permission-declarations-core.js';
export type {
  ApplicationPermissionScope,
  ApplicationInstallationPredicates
} from './application-permission-declarations-core.js';

export { applicationDomains } from './application-permission-port.js';
