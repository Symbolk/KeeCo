import { randomBytes } from 'node:crypto';
import {
  hashPassword,
  newSessionToken,
  passwordPolicyError,
  verifyPassword,
  verifyPasswordDetailed
} from './password.js';
import {
  hashSessionToken,
  normalizeEmail,
  type IdentityStore,
  type SessionRecord,
  type UserRecord
} from './store.js';
import { LoginThrottle, type LoginAttemptInfo } from './throttle.js';

/** Stable public identity error identifiers (frontend errorCodes.ts). */
export const IDENTITY_ERRORS = {
  invalidCredentials: 'E100002',
  accountInactive: 'E100003',
  loginLocked: 'E100007',
  invalidLogin: 'E100010',
  activationInvalid: 'E100011',
  identityUnavailable: 'E100012'
} as const;

export type LoginResult =
  | { ok: true; user: UserRecord; sessionToken: string; session: SessionRecord }
  | {
      ok: false;
      code: (typeof IDENTITY_ERRORS)[keyof typeof IDENTITY_ERRORS];
      message: string;
      attempt: LoginAttemptInfo;
    };

export type ChangePasswordResult = { ok: true } | { ok: false; code: string; message: string };

export interface IdentityServiceOptions {
  store: IdentityStore;
  /** Users authenticate inside this tenant scope (single-tenant profile). */
  tenantId: string;
  sessionTtlMs: number;
  rememberMeTtlMs: number;
  throttle: LoginThrottle;
  /**
   * Legacy deployment's password pepper (peppered-SHA256 format, 64 hex).
   * When set, accounts whose stored hash is still in the legacy format
   * authenticate with their existing password and are transparently
   * re-hashed to PBKDF2 on first successful login. When unset, legacy
   * hashes never authenticate.
   */
  legacyPasswordPepper?: string | undefined;
  now?: () => Date;
  makeId?: (prefix: string) => string;
}

export class IdentityService {
  private readonly store: IdentityStore;
  private readonly tenantId: string;
  private readonly sessionTtlMs: number;
  private readonly rememberMeTtlMs: number;
  private readonly throttle: LoginThrottle;
  private readonly legacyPasswordPepper: string | undefined;
  private readonly now: () => Date;
  private readonly makeId: (prefix: string) => string;

  constructor(options: IdentityServiceOptions) {
    this.store = options.store;
    this.tenantId = options.tenantId;
    this.sessionTtlMs = options.sessionTtlMs;
    this.rememberMeTtlMs = options.rememberMeTtlMs;
    this.throttle = options.throttle;
    this.legacyPasswordPepper = options.legacyPasswordPepper;
    this.now = options.now ?? (() => new Date());
    this.makeId =
      options.makeId ?? ((prefix: string) => `${prefix}_${randomBytes(12).toString('hex')}`);
  }

  /** Create a user (CLI bootstrap / admin flows). Throws DuplicateEmailError. */
  async createUser(input: {
    email: string;
    displayName: string;
    password: string;
    roles?: string[];
    passwordChangeRequired?: boolean;
  }): Promise<UserRecord> {
    const policyError = passwordPolicyError(input.password);
    if (policyError) throw new Error(policyError);
    return this.store.createUser({
      id: this.makeId('usr'),
      tenantId: this.tenantId,
      email: input.email,
      displayName: input.displayName,
      roles: input.roles ?? ['member'],
      passwordHash: await hashPassword(input.password),
      ...(input.passwordChangeRequired !== undefined
        ? { passwordChangeRequired: input.passwordChangeRequired }
        : {})
    });
  }

  async listUsers(): Promise<UserRecord[]> {
    return this.store.listUsers(this.tenantId);
  }

  /**
   * Read one user by id (E01 execution binding): the dispatch-time account
   * liveness check needs the CURRENT status of a previously authenticated
   * subject. Read-only delegation — no enumeration, no credential material.
   */
  async userById(userId: string): Promise<UserRecord | null> {
    return this.store.getUser(userId);
  }

  async login(input: {
    email: string;
    password: string;
    rememberMe?: boolean | undefined;
    ip: string | null;
    userAgent: string | null;
  }): Promise<LoginResult> {
    const key = `${normalizeEmail(input.email)}|${input.ip ?? 'unknown'}`;
    const budget = this.throttle.status(key);
    if (budget.locked) {
      return {
        ok: false,
        code: IDENTITY_ERRORS.loginLocked,
        message: 'Too many failed attempts; try again later',
        attempt: budget.attempt
      };
    }
    const user = await this.store.findUserByEmail(this.tenantId, input.email);
    // Unknown email and wrong password share one code: no account enumeration.
    const verification = user
      ? await verifyPasswordDetailed(input.password, user.passwordHash, this.legacyPasswordPepper)
      : false;
    if (!user || verification === false) {
      const failure = this.throttle.recordFailure(key);
      return {
        ok: false,
        code: IDENTITY_ERRORS.invalidCredentials,
        message: 'Invalid email or password',
        attempt: failure.attempt
      };
    }
    if (user.status !== 'active') {
      return {
        ok: false,
        code: IDENTITY_ERRORS.accountInactive,
        message: 'Account is not active',
        attempt: budget.attempt
      };
    }
    // Legacy-format success: CAS-upgrade the stored hash to PBKDF2 (also
    // clears password_change_required). Best-effort by design — a failed
    // upgrade must not lock the user out; the legacy hash stays verifiable
    // and the next login retries the upgrade.
    if (verification === 'legacy') {
      try {
        await this.store.updatePassword(
          user.id,
          await hashPassword(input.password),
          this.now().toISOString()
        );
      } catch {
        // Upgraded on a later successful login.
      }
    }
    this.throttle.reset(key);
    const rememberMe = input.rememberMe === true;
    const ttl = rememberMe ? this.rememberMeTtlMs : this.sessionTtlMs;
    const sessionToken = newSessionToken();
    const session = await this.store.createSession({
      id: this.makeId('sess'),
      userId: user.id,
      tenantId: user.tenantId,
      tokenHash: hashSessionToken(sessionToken),
      rememberMe,
      expiresAt: new Date(this.now().getTime() + ttl).toISOString(),
      ip: input.ip,
      userAgent: input.userAgent
    });
    return { ok: true, user, sessionToken, session };
  }

  /** Resolve a bearer token to its live principal; null when not valid. */
  async resolveSession(
    token: string
  ): Promise<{ user: UserRecord; session: SessionRecord } | null> {
    const session = await this.store.getSessionByTokenHash(hashSessionToken(token));
    if (!session || session.revokedAt) return null;
    if (Date.parse(session.expiresAt) <= this.now().getTime()) return null;
    const user = await this.store.getUser(session.userId);
    if (!user || user.status !== 'active') return null;
    return { user, session };
  }

  /**
   * Mint a session for a known user without a password round-trip — the
   * OAuth/OAuth-external-identity callback path. The caller MUST have
   * verified the external identity binding before calling this; the mint
   * itself only proves the user exists and is active.
   */
  async mintSessionForUser(
    userId: string,
    rememberMe = false
  ): Promise<{ sessionToken: string; user: UserRecord } | null> {
    const user = await this.store.getUser(userId);
    if (!user || user.status !== 'active') return null;
    const ttl = rememberMe ? this.rememberMeTtlMs : this.sessionTtlMs;
    const sessionToken = newSessionToken();
    await this.store.createSession({
      id: this.makeId('sess'),
      userId: user.id,
      tenantId: user.tenantId,
      tokenHash: hashSessionToken(sessionToken),
      rememberMe,
      expiresAt: new Date(this.now().getTime() + ttl).toISOString(),
      ip: null,
      userAgent: 'oauth-callback'
    });
    return { sessionToken, user };
  }

  async logout(token: string): Promise<void> {
    const session = await this.store.getSessionByTokenHash(hashSessionToken(token));
    if (session && !session.revokedAt) {
      await this.store.revokeSession(session.id, this.now().toISOString());
    }
  }

  async changePassword(input: {
    userId: string;
    sessionId: string;
    currentPassword: string;
    newPassword: string;
  }): Promise<ChangePasswordResult> {
    const user = await this.store.getUser(input.userId);
    if (!user)
      return { ok: false, code: IDENTITY_ERRORS.invalidCredentials, message: 'User not found' };
    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
      return {
        ok: false,
        code: IDENTITY_ERRORS.invalidCredentials,
        message: 'Current password is incorrect'
      };
    }
    const policyError = passwordPolicyError(input.newPassword);
    if (policyError) return { ok: false, code: IDENTITY_ERRORS.invalidLogin, message: policyError };
    await this.store.updatePassword(
      user.id,
      await hashPassword(input.newPassword),
      this.now().toISOString()
    );
    // Existing sessions elsewhere must re-authenticate with the new password.
    await this.store.revokeOtherSessions(user.id, input.sessionId, this.now().toISOString());
    return { ok: true };
  }

  /**
   * Operator password reset (CLI): no current-password check — this is the
   * recovery path for migrated legacy accounts on the forced-reset path.
   * Clears passwordChangeRequired and revokes every live session.
   */
  async resetPassword(input: {
    email: string;
    newPassword: string;
  }): Promise<{ ok: true; userId: string } | { ok: false; code: string; message: string }> {
    const user = await this.store.findUserByEmail(this.tenantId, input.email);
    if (!user)
      return { ok: false, code: IDENTITY_ERRORS.invalidCredentials, message: 'User not found' };
    const policyError = passwordPolicyError(input.newPassword);
    if (policyError) return { ok: false, code: IDENTITY_ERRORS.invalidLogin, message: policyError };
    await this.store.updatePassword(
      user.id,
      await hashPassword(input.newPassword),
      this.now().toISOString()
    );
    await this.store.revokeOtherSessions(user.id, '', this.now().toISOString());
    return { ok: true, userId: user.id };
  }
}
