/**
 * Cross-device authorization plane (EC-03/EC-06 identity side, 授权 EC-03:
 * "解析 account/device/workload"). Two jobs:
 *
 * 1. `resolveDevicePrincipal` — a DEVICE principal is derived from the
 *    presented device credential (its active generation), never from a
 *    self-reported device/account id (I07). A blocked, expired, retired or
 *    unknown credential names NO principal, so every authorization built on a
 *    stale device identity fails closed.
 * 2. The authorization cache — decisions the ONLINE authority already made
 *    may be replayed while the authority is unreachable (device offline),
 *    bounded by a HARD deadline: `max(now, trust floor)` (H14 — a rolled-back
 *    clock never extends a deadline), and never outliving the credential that
 *    seeded them (rotation/revocation/merge retire the generation, which
 *    invalidates the cache on the very next lookup). An expired entry is a
 *    miss with an explainable cause (R06: 等待/失败可解释), never a silent
 *    re-verification against a wider authority.
 *
 * The cache stores decisions, not permissions: `scopeKey` is the caller's
 * stable decision key (e.g. `session:<id>:artifact.write`) and the stored
 * verdict is opaque to identity. Only an ELIGIBLE credential may seed an
 * entry — a dying credential cannot buy offline grace.
 */

export interface DeviceAuthorizationPrincipal {
  deviceId: string;
  accountId: string;
  generation: number;
  /**
   * The account's owner user id, when set — the directory subject a device
   * principal's authorization queries run as (the composition root maps this
   * to `AuthorizationQuery.subjectId`; identity itself judges scopes, never
   * invents them). Null for accounts without an owner user row.
   */
  ownerUserId: string | null;
  /** The credential's own offline hard deadline, if it has one. */
  expiresAt: string | null;
}

export interface CachedAuthorizationDecision {
  allowed: boolean;
  reason: string;
}

export type AuthorizationCacheSeed =
  | { stored: true; expiresAt: string }
  | {
      stored: false;
      cause: 'unknown_credential' | 'credential_blocked' | 'credential_expired';
    };

export type AuthorizationCacheLookup =
  | {
      hit: true;
      decision: CachedAuthorizationDecision;
      accountId: string;
      expiresAt: string;
    }
  | {
      hit: false;
      cause:
        | 'unknown_credential'
        | 'credential_blocked'
        | 'credential_expired'
        | 'no_entry'
        | 'entry_expired';
    };

/**
 * Why a presented credential names no principal, in the port's own
 * vocabulary (R06: a denial must be explainable, not a flat null).
 */
export type DeviceCredentialDenial =
  'unknown_credential' | 'credential_blocked' | 'credential_expired';

export interface DeviceAuthorizationPort {
  /**
   * Device principal from the presented credential. Null when the credential
   * is unknown, retired, blocked, expired, or its account is not an active
   * account principal — no existence leak, no partial principal.
   */
  resolveDevicePrincipal(input: {
    deviceKey: string;
  }): Promise<DeviceAuthorizationPrincipal | null>;

  /**
   * Optional classification of WHY a credential names no principal, for the
   * device-subject authorization face (and any caller that must distinguish
   * an explainable expired-credential wait from a revoked one). Returns null
   * when the credential WOULD resolve a principal — the authoritative answer
   * is always `resolveDevicePrincipal`, never this method. Optional so the
   * minimal port stays two methods for non-authoritative consumers.
   */
  explainDeviceCredential?(input: { deviceKey: string }): Promise<DeviceCredentialDenial | null>;

  /**
   * Seed the offline cache for one decision key. The hard deadline is
   * `min(authorityTtlMs?, cacheTtlMs)` from EFFECTIVE time; the floor
   * ratchets (H14).
   */
  cacheAuthorization(input: {
    deviceKey: string;
    scopeKey: string;
    decision: CachedAuthorizationDecision;
    /** Caller-supplied authority bound (e.g. the grant's own expiry). */
    authorityTtlMs?: number;
  }): Promise<AuthorizationCacheSeed>;

  /**
   * Replay a cached decision. Credential state is checked FIRST: a dead or
   * rotated credential is a miss even with a live entry, so revocation beats
   * cache. Expired entries are deleted and reported as misses.
   */
  cachedAuthorization(input: {
    deviceKey: string;
    scopeKey: string;
  }): Promise<AuthorizationCacheLookup>;
}
