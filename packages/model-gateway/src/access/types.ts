/**
 * Gateway API key domain types (P09; P01c extends them with service-account
 * binding, legacy hash schemes and rotation overlap). Keys authenticate
 * machine-to-machine model access at the gateway; they are tenant-scoped
 * bearer secrets, not user sessions. The plaintext token exists exactly
 * once — at create/rotate — and is never persisted; new writes use the
 * CURRENT scheme (`v2:` + base64url(sha256)), looked up directly (256-bit
 * random tokens need no salt). Rows imported from the legacy database keep
 * their own scheme via `hashScheme` and are upgraded on first verify.
 */

export type GatewayKeyStatus = 'active' | 'revoked';

/** Legacy purposes (0034 CHECK): what kind of client holds the key. */
export type GatewayKeyPurpose = 'general' | 'coding_agent';
export type GatewayAppKind = 'api_key' | 'coding_agent';

/**
 * Hash-scheme authority (P01c). The SAME `v2:` prefix means DIFFERENT
 * algorithms in the legacy database and here, so the prefix alone can never
 * select the verifier:
 *
 * - `sha256-b64url` — THIS repo's scheme since 0010: `v2:` + base64url(
 *   sha256(token)). Unkeyed; every stored row created by this code has it
 *   (explicitly since P01c, by column default before).
 * - `legacy-sha256-hex` — legacy version 1: plain hex(sha256(token)), no
 *   prefix. Verification-only: a successful check CAS-upgrades the row.
 * - `legacy-hmac-sha256-b64` — legacy version 2: `v2:` + base64
 *   RawStdEncoding(HMAC-SHA-256(pepper, token)) with a ≥32-byte deployment
 *   pepper. NOT the same algorithm as this repo's `v2:` rows despite the
 *   identical prefix — legacy imports must declare this scheme explicitly.
 */
export type GatewayHashScheme = 'sha256-b64url' | 'legacy-sha256-hex' | 'legacy-hmac-sha256-b64';

export const CURRENT_HASH_SCHEME: GatewayHashScheme = 'sha256-b64url';

/** Legacy token alphabet; accepted at verification alongside `lkdg_`. */
export const LEGACY_TOKEN_PREFIX = 'sk-tl-';

/** Stored row shape (0010 + P01c forward-only columns). `tokenHash` never leaves the server. */
export interface GatewayApiKeyRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string | null;
  readonly name: string;
  /** Masked display form, e.g. `lkdg_abc1…xyz9` — never the full token. */
  readonly tokenPreview: string;
  readonly tokenHash: string;
  readonly scopes: Record<string, unknown>;
  readonly status: GatewayKeyStatus;
  readonly expiresAt: string | null;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** P01c binding to an identity service account (null = personal key). */
  readonly serviceAccountId?: string | null;
  readonly purpose?: GatewayKeyPurpose;
  readonly appKind?: GatewayAppKind;
  /** Overlap window deadline for rotated keys; active until it passes. */
  readonly rotationDueAt?: string | null;
  /**
   * The replacement this row was rotated to (plan §5): set on the OLD key by
   * the governed rotate, in the same transaction that mints the replacement.
   * A long run's held credential may ONLY hand over to this exact successor,
   * after the non-expansion check — never to an arbitrary new key.
   */
  readonly replacementKeyId?: string | null;
  /** Absent = CURRENT (pre-P01c rows were all created by this code). */
  readonly hashScheme?: GatewayHashScheme;
}

/** What callers and management views see: everything except the hash. */
export type GatewayApiKeyView = Omit<GatewayApiKeyRecord, 'tokenHash'>;

export type GatewayKeyErrorCode =
  | 'gateway_key_not_found'
  | 'gateway_key_revoked'
  | 'gateway_key_expired'
  | 'gateway_key_rotation_due'
  | 'gateway_key_invalid'
  | 'gateway_key_forbidden'
  /** The service/plugin is disposed or closing (Cordis lifecycle, P01c r2). */
  | 'gateway_key_unavailable';

export class GatewayKeyError extends Error {
  readonly code: GatewayKeyErrorCode;
  constructor(code: GatewayKeyErrorCode, message: string) {
    super(message);
    this.name = 'GatewayKeyError';
    this.code = code;
  }
}
