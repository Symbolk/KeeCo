/**
 * M1 local-default identity seam (A05 host side, design E/07).
 *
 * M1's promise is a local default WITHOUT a cloud account. That bootstrap is
 * A02's: `SqliteAccountIdentityStore.localDefault` writes account + unusable
 * credential + personal tenant + owner user + admin binding + audit + a live
 * session as ONE transaction batch, and the singleton marker makes a second
 * default structurally impossible. This module is the host seam over that
 * store and nothing else — it owns no policy, no default and no credential.
 *
 * Honest preconditions, stated rather than worked around:
 *
 * - `@keeco/identity` imports `pg` and Cordis at package level, so — like
 *   `run-ledger`/`authorization-cache` — this needs a Node-compatible device
 *   runtime and is NOT re-exported from the browser-safe barrel. An M0 PWA
 *   must never load it.
 * - The caller supplies the use-case metadata (`ip`, `userAgent`, `deviceKey`).
 *   A device host has no HTTP request: passing invented request values would
 *   put fiction in the audit trail, so this seam requires them explicitly.
 * - Session lifetimes are the caller's declared settings; this seam refuses a
 *   non-positive or non-integer TTL instead of letting a zero-length session
 *   be created by accident.
 */

import { SqliteAccountIdentityStore, type AccountUseCaseMetadata } from '@keeco/identity';
import { assertSqliteDriverShape, type SqliteDriverPort } from '@keeco/storage/driver';

export interface MobileLocalIdentityOptions {
  /** Live session lifetime the device host wants (positive integer ms). */
  readonly sessionTtlMs: number;
  /** "Remember me" lifetime; must be >= sessionTtlMs to mean anything. */
  readonly rememberMeTtlMs: number;
  /** Injected clock (tests); identity defaults to the wall clock. */
  readonly now?: () => Date;
}

function assertTtl(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer of milliseconds`);
  }
}

/**
 * Opens the local identity authority on the mobile owner driver.
 *
 * The returned store is A02's; call it as `localDefault(metadata)` — the first
 * call bootstraps the local default, every later call (and every restart over
 * the same file) mints a session for that same account.
 */
export async function openMobileLocalIdentity(
  database: SqliteDriverPort,
  options: MobileLocalIdentityOptions
): Promise<SqliteAccountIdentityStore> {
  assertSqliteDriverShape(database);
  assertTtl('sessionTtlMs', options.sessionTtlMs);
  assertTtl('rememberMeTtlMs', options.rememberMeTtlMs);
  if (options.rememberMeTtlMs < options.sessionTtlMs) {
    throw new TypeError('rememberMeTtlMs must not be shorter than sessionTtlMs');
  }
  return SqliteAccountIdentityStore.open(database, {
    sessionTtlMs: options.sessionTtlMs,
    rememberMeTtlMs: options.rememberMeTtlMs,
    ...(options.now === undefined ? {} : { now: options.now })
  });
}

/**
 * The principal's account id, as the local default reports it. Kept here so a
 * caller does not have to know that the id is nested under `authentication`
 * (a shape that is identity's to change).
 */
export function localDefaultAccountId(
  result: Awaited<ReturnType<SqliteAccountIdentityStore['localDefault']>>
): string {
  return result.login.principal.authentication.accountId;
}

/** Metadata a device host can honestly build for its own local default. */
export function mobileLocalDefaultMetadata(input: {
  readonly deviceKey?: string;
  readonly userAgent?: string;
}): AccountUseCaseMetadata {
  // There is no request: `ip` is null, not a placeholder address, and the user
  // agent is the host's own app identifier when it has one.
  return {
    ip: null,
    userAgent: input.userAgent ?? null,
    ...(input.deviceKey === undefined ? {} : { deviceKey: input.deviceKey })
  };
}
