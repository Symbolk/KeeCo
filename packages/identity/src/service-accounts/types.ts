/**
 * Service-account domain types (P01c), ported from the legacy gateway
 * governance contract (`internal/modules/gateway`):
 *
 * - A service account is a tenant-scoped machine identity. It owns NO
 *   credential itself: credentials are gateway_api_keys bound to it by
 *   service_account_id (model-gateway package). This package is the
 *   authority for the ACCOUNT facts; the gateway stays the single key
 *   authority.
 * - `ownerUserId` is responsibility attribution — an active user in the same
 *   tenant who is accountable for what the account's keys do. It is NEVER
 *   the running principal: authenticating a service-account key yields the
 *   service subject `{kind:'service', id: account.id}`, never the owner.
 * - Scope arrays are the ceiling a bound key may request (legacy
 *   `authorizeAccountSQL` grant shape). Empty arrays inherit downstream as
 *   unrestricted because the legacy key-scope semantics treat an empty array
 *   as "no restriction recorded", not "nothing allowed".
 */

export type ServiceAccountStatus = 'active' | 'disabled';

/** Stored row shape. Mirrors legacy `service_accounts` (0037 + 0195). */
export interface ServiceAccountRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly ownerUserId: string;
  readonly name: string;
  readonly description: string;
  readonly status: ServiceAccountStatus;
  readonly scopes: readonly string[];
  readonly endpointScope: readonly string[];
  readonly modelScope: readonly string[];
  readonly workspaceScope: readonly string[];
  readonly ipAllowlist: readonly string[];
  /**
   * Optimistic-concurrency counter (P01c round 2, plan §2.1): 1 at create,
   * +1 per committed update. Consumers compare revisions to detect that the
   * facts behind an accepted authorization changed; it never gates by itself.
   */
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * Owner liveness fact for machine revalidation (plan §4). `status` is the
 * owner USER's status; 'missing' means the owner no longer resolves inside
 * the account's tenant (deleted user, or the legacy import quarantined the
 * row) — a service account without a live owner fails revalidation.
 */
export type ServiceAccountOwnerStatus = 'active' | 'suspended' | 'archived' | 'missing';

export interface ServiceAccountOwnerFact {
  readonly userId: string;
  readonly status: ServiceAccountOwnerStatus;
}

/**
 * What a key-mint authorization receives from an ACTIVE account (legacy
 * `authorizeAccountSQL`: status='active' AND NOT deleted, nothing else).
 * A disabled or unknown account has no grant — fail closed.
 */
export interface ServiceAccountGrant {
  readonly ownerUserId: string;
  readonly scopes: readonly string[];
  readonly endpointScope: readonly string[];
  readonly modelScope: readonly string[];
  readonly workspaceScope: readonly string[];
  readonly ipAllowlist: readonly string[];
}

/** Write payload shared by create and update (legacy ServiceAccountCommand). */
export interface ServiceAccountWriteInput {
  readonly tenantId: string;
  readonly name: string;
  readonly description?: string;
  /** Defaults to the acting user; must resolve to an active same-tenant user. */
  readonly ownerUserId?: string;
  readonly status?: string;
  readonly scopes?: readonly string[];
  readonly endpointScope?: readonly string[];
  readonly modelScope?: readonly string[];
  readonly workspaceScope?: readonly string[];
  readonly ipAllowlist?: readonly string[];
}

export type ServiceAccountErrorKind =
  'unauthenticated' | 'forbidden' | 'invalid' | 'unavailable' | 'not_found';

export class ServiceAccountError extends Error {
  constructor(
    readonly kind: ServiceAccountErrorKind,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ServiceAccountError';
  }
}

/** Legacy `cleanStrings`: trim, drop blanks, dedupe, order-preserving. */
export function cleanScopeStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (value === '' || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** Legacy `normalizeAccountStatus`: anything but 'disabled' means 'active'. */
export function normalizeServiceAccountStatus(status: string | undefined): ServiceAccountStatus {
  return status?.trim().toLowerCase() === 'disabled' ? 'disabled' : 'active';
}

/**
 * Legacy 12-char alphanumeric short id (`gen_short_id`). The rng contract is
 * `() => number` over [0,1) exactly like Math.random: the first round's
 * `(n: number) => number` signature silently passed 62 to Math.random —
 * which ignores it — making every id "aaaaaaaaaaaa" and the second create
 * in one store spin in the collision loop forever.
 */
export function newServiceAccountId(random: () => number = Math.random): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let id = '';
  for (let i = 0; i < 12; i += 1) id += alphabet[Math.floor(random() * alphabet.length)];
  return id;
}
