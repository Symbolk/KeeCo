import { createHash, pbkdf2 as pbkdf2Callback, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const pbkdf2 = promisify(pbkdf2Callback);

/**
 * Password hashing in the legacy-compatible PBKDF2-SHA256 record format
 * `$pbkdf2-sha256$<iterations>$<base64url salt>$<base64url key>$`
 * (docs/migration/data-mapping.md), so hashes produced by the old system can
 * be verified as-is during data migration.
 *
 * The older deterministic format — `sha256hex("<pepper>:<password>")`, 64 hex
 * chars, pepper `tongminglaic-v1` in the legacy deployment
 * (backend/internal/modules/identity/integration/password/hasher.go) — is
 * supported read-only when the operator configures the legacy pepper: those
 * accounts keep logging in with their existing password and are transparently
 * re-hashed to PBKDF2 on first successful login (CAS upgrade in
 * IdentityService.login). Without a configured pepper the legacy format
 * never authenticates, exactly as before.
 */
const ALGORITHM = 'pbkdf2-sha256';
export const PASSWORD_ITERATIONS = 600_000;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const DIGEST = 'sha256';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 256;

export function passwordPolicyError(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return 'Password must be at least 8 characters';
  if (password.length > PASSWORD_MAX_LENGTH) return 'Password is too long';
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await pbkdf2(password, salt, PASSWORD_ITERATIONS, KEY_BYTES, DIGEST);
  return [
    '',
    ALGORITHM,
    String(PASSWORD_ITERATIONS),
    salt.toString('base64url'),
    key.toString('base64url')
  ].join('$');
}

/** Constant-time verification. Unknown formats never authenticate. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  return (await verifyPasswordDetailed(password, stored)) !== false;
}

export type PasswordVerification = 'pbkdf2' | 'legacy' | false;

const LEGACY_HEX_PATTERN = /^[0-9a-f]{64}$/;
/** Deterministic stand-in burned on the legacy path to close the
 *  adaptive-vs-legacy timing gap the same way the old hasher did. */
const DUMMY_PASSWORD = 'identity-dummy-password';
let cachedDummyHash: string | null = null;

/**
 * Verification with scheme reporting: `'pbkdf2'` for current records,
 * `'legacy'` for a peppered-SHA256 match (caller must CAS-upgrade the stored
 * hash), `false` otherwise. The legacy comparison is constant-time and burns
 * one adaptive verification alongside, mirroring the legacy Go hasher.
 */
export async function verifyPasswordDetailed(
  password: string,
  stored: string,
  legacyPepper?: string
): Promise<PasswordVerification> {
  const parts = stored.split('$');
  if (parts.length === 5 && parts[1] === ALGORITHM) {
    // split('$') on "$algo$iters$salt$key$" yields ['', algo, iters, salt, key]
    const iterations = Number(parts[2]);
    if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 5_000_000)
      return false;
    const salt = Buffer.from(parts[3]!, 'base64url');
    const expected = Buffer.from(parts[4]!, 'base64url');
    if (salt.length === 0 || expected.length === 0) return false;
    const actual = await pbkdf2(password, salt, iterations, expected.length, DIGEST);
    return timingSafeEqual(actual, expected) ? 'pbkdf2' : false;
  }
  if (!legacyPepper) return false;
  const legacyMatch =
    LEGACY_HEX_PATTERN.test(stored) &&
    timingSafeEqual(
      createHash('sha256').update(`${legacyPepper}:${password}`).digest(),
      Buffer.from(stored, 'hex')
    );
  cachedDummyHash ??= await hashPassword(DUMMY_PASSWORD);
  await verifyPassword(DUMMY_PASSWORD, cachedDummyHash);
  return legacyMatch ? 'legacy' : false;
}

/** New random session token. Only its SHA-256 hash is ever stored. */
export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}
