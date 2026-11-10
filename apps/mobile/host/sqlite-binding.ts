/**
 * Native SQLite binding a mobile / restricted-device shell supplies to the
 * portable driver bridge (E 批 / EC-07, A05 host side).
 *
 * The bridge (`sqlite-driver.ts`) owns every owner invariant the domain
 * adapters rely on — batch atomicity, expectRows guards, migration
 * bookkeeping, close drainage, typed failures — so every host shares one
 * contract. This file is only the platform edge: the host's native handle,
 * reduced to two synchronous calls.
 *
 * - `execute` runs ONE statement and reports whether it exposes result
 *   columns. The adapter decides read vs write exactly as SQLite does
 *   (`sqlite3_column_count > 0`), returns rows for reads and the change
 *   count for writes.
 * - `executeScript` runs a multi-statement script (Android `execSQL`, the
 *   iOS `sqlite3_prepare_v2` loop, node:sqlite `exec`). Parameters are
 *   forbidden on scripts by the port; the bridge rejects them first.
 * - Integer reads MUST fail closed (port R22): a value outside
 *   ±(2^53 − 1) is rejected instead of being rounded. Throwing an `Error`
 *   whose `message` or `code` is the taxonomy token
 *   `sqlite_integer_out_of_range` is enough — the bridge re-types it.
 * - `close` releases the native handle and must be idempotent: the bridge may
 *   retry after a failed drain.
 * - `exclusive` is a host CLAIM, true only when the platform guarantees this
 *   process is the file's only owner (an app-private container does; a
 *   shared/exported document does not). The bridge refuses to open without
 *   it, because cross-process second owners are outside SQLite's own
 *   exclusion story once a file is shared.
 *
 * No Node builtin, Electron or DOM API is referenced here, so a native shell
 * adapter and a plain-Node test adapter can both implement it.
 */

export type MobileSqliteValue = string | number | null | Uint8Array;

export interface MobileSqliteRow {
  [column: string]: MobileSqliteValue;
}

export interface MobileSqliteOutcome {
  /** True when the statement exposes result columns (a read). */
  readonly read: boolean;
  readonly rows: MobileSqliteRow[];
  readonly changes: number;
}

export interface MobileSqliteBinding {
  /** Absolute path of the database file inside the app's private container. */
  readonly path: string;
  /** True only when the host guarantees this process is the sole owner. */
  readonly exclusive: boolean;
  execute(sql: string, params: readonly MobileSqliteValue[]): MobileSqliteOutcome;
  executeScript(sql: string): void;
  close(): void;
}
