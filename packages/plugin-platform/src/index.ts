/**
 * @keeco/plugin-platform — plugin lifecycle: import (metadata only,
 * never executes), install with dependency locking, enable/disable with
 * control_version CAS, uninstall as tombstone. Trusted/untrusted boundary:
 * only trusted packages may activate in the API process; untrusted execution
 * is P07 isolated-hosting scope. Bundle bytes and artifact storage are P13.
 */
export type {
  PluginDependency,
  PluginDesiredState,
  PluginInstallationRecord,
  PluginObservedState,
  PluginPackageRecord,
  PluginPlatformErrorCode,
  PluginScopeKind,
  PluginTrust
} from './types.js';
export { PluginPlatformError, assertValidDigest, assertValidVersion } from './types.js';
export type { InstallationPatch, PluginPlatformStore } from './port.js';
export { InMemoryPluginPlatformStore } from './memory.js';
export { PgPluginPlatformStore } from './pg.js';
export {
  PgPluginOwnerStore,
  type PluginOwnerStore,
  type PluginOwnerClaim,
  type PluginOwnerStatus
} from './owners.js';
export { lockDependencies } from './dependencies.js';
export { assertCompatiblePeers } from './peers.js';
export type { DependencyLock, DependencyLockEntry } from './dependencies.js';
export { validateArchiveEntries } from './archive.js';
export { PluginPlatformService } from './service.js';
export type { PluginPlatformServiceOptions } from './service.js';
export type { PluginActivationHandle, PluginActivator } from './activation.js';
export { PluginActivationCleanupError } from './activation.js';
export {
  pluginDependencySchema,
  pluginInstallSchema,
  pluginLifecycleSchema,
  pluginPackageRegisterSchema
} from './schemas.js';
export type { InstallInput, InstallResult, RegisterPackageInput } from './service.js';

export * from './standard-types.js';
export { StandardPluginService } from './standard-service.js';
export type { StandardPluginServiceOptions } from './standard-service.js';

// B02: durable harness control gate + installation→host lifecycle service.
export { PgControlGate, type PgControlGateOptions } from './harness-gate.js';
export {
  HarnessInstallationService,
  type HarnessInstallationPortOptions,
  type InstallationLifecycleRequest,
  type HarnessBootstrapPort,
  type HarnessEntrySnapshot
} from './harness-port.js';
export { archiveFromEntries } from './harness-port.js';
export {
  PgRunLedgerPort,
  type BridgeRunSettlement,
  type PgRunLedgerOptions
} from './run-ledger.js';

// P11 (V94 审批继续): durable bridged tool approvals — agent_run_tool_approvals.
export { PgRunToolApprovalPort } from './run-tool-approvals.js';

// F01: the production DSH session-persistence backend (§28.2).
export {
  PgSessionPersistence,
  createPgSessionPersistencePlugin,
  type PgSessionPersistenceOptions
} from './session-persistence.js';

export { SqliteSessionPersistence, createSqliteSessionPersistencePlugin } from './sqlite-session-persistence.js';
