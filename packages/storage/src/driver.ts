import { SqliteOwnerError } from './sqlite-errors.js';

/**
 * Portable local SQLite driver port (E 批 / EC-07 M1-M2 — A02 goal line
 * "所有平台依赖按能力隔离，不为手机引入 Node worker").
 *
 * The Node transport (`SqliteDatabase` in sqlite.ts: worker thread +
 * node:sqlite + OS owner lock) stays the DESKTOP authority; a mobile or
 * restricted-device host implements THIS port over its native SQLite binding
 * and the composition root injects it wherever the domain adapters take a
 * structurally compatible owner database (identity's `SqliteOwnerDatabase`
 * is the read/coordinate subset of this contract). This module — like
 * sqlite-errors.ts — imports no Node builtin, so non-Node hosts can load it
 * and raise the same typed errors.
 *
 * Host-bound transport seam (mobile precedent): the binding may be fully
 * synchronous — `executeScript('BEGIN IMMEDIATE')` and every statement run
 * through the HOST binding, while the bridge sets `busy_timeout`/WAL once at
 * bootstrap. The port only requires the method surface below plus the owner
 * invariants; threading model and pragma timing stay host decisions.
 *
 * Owner invariants every driver MUST provide (the conformance suite in
 * driver-conformance.ts checks each one):
 *
 * 1. Single owner: at most one live driver instance per database file; a
 *    second concurrent owner must be refused (`sqlite_owner_locked` on the
 *    Node transport — the locking primitive is host-specific, the exclusion
 *    is not).
 * 2. `transaction` is ONE all-or-nothing batch: statements run sequentially,
 *    any failure rolls back the whole batch and rejects with a taxonomy
 *    code; no async callbacks inside (commands cannot interleave at await
 *    points).
 * 3. `coordinate` is an in-process mutex per key — explicitly NOT a
 *    transaction; it never commits or rolls back anything.
 * 4. `migrate` keeps per-domain version + statement-checksum bookkeeping:
 *    idempotent re-runs, checksum mismatch, version-gap and
 *    newer-than-runtime refusals all typed.
 * 5. `close` drains `beforeClose` barriers first (a failed barrier rejects
 *    the close and leaves the driver usable and retryable); after a resolved
 *    close every method rejects `sqlite_owner_closed`.
 * 6. Failures surface as `SqliteOwnerError` taxonomy codes — never as raw
 *    native driver messages — so domain adapters can branch identically on
 *    every host.
 */

/** Driver-level value domain (same shape as the Node transport's). */
export type SqliteDriverValue = string | number | null | Uint8Array;

export interface SqliteDriverStatement {
  sql: string;
  params?: readonly SqliteDriverValue[];
  /** Guard: exact row count for reads, exact change count for writes. */
  expectRows?: number;
  /** Multi-statement script; `params` forbidden on scripts. */
  script?: boolean;
}

export interface SqliteDriverResult {
  rows: Record<string, SqliteDriverValue>[];
  changes: number;
}

export interface SqliteDriverPort {
  /** Absolute database file path (identity of the owner domain). */
  readonly path: string;
  query(sql: string, params?: readonly SqliteDriverValue[]): Promise<SqliteDriverResult>;
  transaction(statements: readonly SqliteDriverStatement[]): Promise<SqliteDriverResult[]>;
  coordinate<T>(key: string, work: () => Promise<T>): Promise<T>;
  migrate(
    domain: string,
    version: number,
    statements: readonly SqliteDriverStatement[]
  ): Promise<void>;
  /** Register a drain barrier for close(); returns its remover. */
  beforeClose(drain: () => Promise<void>): () => void;
  close(): Promise<void>;
}

const DRIVER_MEMBERS: readonly (keyof SqliteDriverPort)[] = [
  'query',
  'transaction',
  'coordinate',
  'migrate',
  'beforeClose',
  'close'
];

/**
 * Composition-time structural check: a host-supplied driver object must
 * carry every member as a function and a string `path` before it is trusted
 * with domain stores. Fails closed with the typed taxonomy instead of a
 * later "x is not a function" deep inside an adapter.
 */
export function assertSqliteDriverShape(candidate: unknown): asserts candidate is SqliteDriverPort {
  if (typeof candidate !== 'object' || candidate === null) {
    throw new SqliteOwnerError('sqlite_driver_shape', 'SQLite driver must be an object');
  }
  const record = candidate as Record<string, unknown>;
  const missing: string[] = [];
  for (const member of DRIVER_MEMBERS) {
    if (typeof record[member] !== 'function') missing.push(member);
  }
  if (typeof record['path'] !== 'string') missing.push('path');
  if (missing.length) {
    throw new SqliteOwnerError(
      'sqlite_driver_shape',
      `SQLite driver is missing members: ${missing.join(', ')}`
    );
  }
}

// Taxonomy re-export so a host can classify driver failures WITHOUT loading
// the Node transport: `@keeco/storage` (main) and `./local` both reach
// sqlite.ts → node:worker_threads, which mobile shells cannot load. With
// these lines `./driver` is the complete portable surface — port +
// conformance suite + classification codes (the A05 mobile bridge consumes
// exactly these symbols).
export {
  SqliteOwnerError,
  classifySqliteFailure,
  isSqliteOwnerErrorCode
} from './sqlite-errors.js';
export type { SqliteOwnerErrorCode } from './sqlite-errors.js';
// Restart-safe domain migration orchestration (A01 ruling 2026-10-18) —
// typed over the port vocabulary above (its only import is a type-only one
// back into this file, so zero runtime dependencies), re-exported here so
// every domain's migration entry — including mobile-closed ones like
// identity — composes the ONE implementation without the Node transport.
export {
  applyDomainMigrations,
  type DomainMigrationDatabase,
  type DomainMigrationStep
} from './domain-migrations.js';
