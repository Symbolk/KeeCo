/**
 * Portable subpath entry (`@keeco/agent-runtime/portable`, phase 5b
 * 2026-10-23).
 *
 * The durable Run-ledger slice a non-Node trusted runtime (the mobile
 * trusted-engine bundle) may load: the SAME `SqliteRunStore` the desktop
 * composition uses, its schema migrations and its session-ledger queries —
 * no execution pump, no Cordis, no Node builtins in the closure. Installs NO
 * facility defaults: a portable host must install the hash and deep-equal
 * ports (`setDefaultAgentRuntimeHash` / `setDefaultAgentRuntimeDeepEqual`,
 * typically from the same native crypto facility identity uses) before first
 * use. The Node barrel (`.`) exports these same objects AND installs the
 * Node defaults, so existing consumers are unchanged.
 */
export { SqliteRunStore } from './store/sqlite.js';
export {
  RUN_STORE_SCHEMA_VERSION,
  runStoreMigrateStatements
} from './store/sqlite-schema.js';
export type { SqliteSessionLedgerQueries } from './store/sqlite-session-ledger.js';
export {
  setDefaultAgentRuntimeHash,
  requireDefaultAgentRuntimeHash,
  setDefaultAgentRuntimeDeepEqual,
  requireDefaultAgentRuntimeDeepEqual,
  type AgentRuntimeHashPort,
  type AgentRuntimeDeepEqualPort
} from './platform-facilities.js';
