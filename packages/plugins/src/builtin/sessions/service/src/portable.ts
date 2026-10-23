/**
 * Portable subpath entry (`@keeco/session/portable`, phase 5b 2026-10-23).
 *
 * The durable session slice a non-Node trusted runtime (the mobile
 * trusted-engine bundle) may load: the SAME `SqliteSessionStore` (store +
 * projection + goal owner, constructor `(database, runs)`), the SAME
 * `SqliteRunBindingPort` and `SqliteProjects` the desktop personal-local
 * composition mounts, plus the hash port. No `pg`, no Node builtins in the
 * closure. Installs NO hash default: a portable host must call
 * `setDefaultSessionsHash` before first use. The Node barrel (`.`) exports
 * these same classes AND keeps the Node default installed, so existing
 * consumers are unchanged.
 */
export { SqliteSessionStore } from './sqlite.js';
export type {
  SessionSqlValue,
  SessionSqlStatement,
  SessionSqlResult,
  SessionSqliteDatabase,
  SessionRunBindingRequest,
  SessionRunBindingResult,
  SessionRunBindingPort
} from './sqlite.js';
export { SqliteRunBindingPort } from './delegation-run-binding-port-sqlite.js';
export { SqliteProjects } from './projects-sqlite.js';
export { ProjectError } from './project-errors.js';
export {
  setDefaultSessionsHash,
  requireDefaultSessionsHash,
  type SessionsHashPort
} from './platform-hash.js';
