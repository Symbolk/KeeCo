import { PersonalSpaceBusyError, type PersonalSpaceDeletion } from './personal-space-purge.js';
import { newEntityId } from '@keeco/ids';
import {
  hashPassword,
  newSessionToken,
  passwordPolicyError,
  verifyPassword,
  verifyPasswordDetailed
} from './password.js';
import {
  DuplicateEmailError,
  NotPersonalSpaceError,
  AccountClosurePendingError,
  hashSessionToken,
  normalizeEmail,
  type IdentityStore,
  type CreatePersonalAccountInput,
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

/** Self-service registration failure codes (new surface; not legacy E-codes). */
export const REGISTRATION_ERRORS = {
  invalidRegistration: 'invalid_registration',
  emailAlreadyRegistered: 'email_already_registered'
} as const;

/** Account-purge failure codes (D7 deletion right; new surface). */
export const ACCOUNT_ERRORS = {
  notFound: 'not_found',
  notPersonalSpace: 'not_personal_space',
  busy: 'personal_space_busy',
  closurePending: 'account_closure_pending'
} as const;

export type PurgeOwnAccountResult =
  | { ok: true; deletion?: PersonalSpaceDeletion }
  | { ok: false; code: (typeof ACCOUNT_ERRORS)[keyof typeof ACCOUNT_ERRORS]; message: string };

export type RegisterPersonalAccountResult =
  | { ok: true; user: UserRecord; sessionToken: string; session: SessionRecord }
  | {
      ok: false;
      code: (typeof REGISTRATION_ERRORS)[keyof typeof REGISTRATION_ERRORS];
      message: string;
    };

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
    this.makeId = options.makeId ?? (() => newEntityId());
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
   * D8 self-service registration (the default ToC posture): one atomic
   * transaction lands the personal tenant (kind='personal'), the user holding
   * tenant_admin, and the directory binding — then mints a session so the
   * journey is "register and land directly in the workspace". No
   * preconditions, no admin action. The email owns at most one personal
   * account; the same email in organization tenants (D10 topology) does not
   * block registration.
   */
  async registerPersonalAccount(input: {
    email: string;
    password: string;
    displayName?: string | undefined;
    ip: string | null;
    userAgent: string | null;
    deviceKey?: string | undefined;
  }): Promise<RegisterPersonalAccountResult> {
    return this.createPersonalAccount(input);
  }

  /** Enroll independent credentials while a managed identity is still usable.
   * Existing personal identities are never linked or overwritten by email. */
  async provisionPersonalSpace(input: {
    userId: string;
    currentPassword: string;
    password: string;
    ip: string | null;
    userAgent: string | null;
    deviceKey?: string | undefined;
  }): Promise<RegisterPersonalAccountResult> {
    const key = `personal-enrollment:${input.userId}|${input.ip ?? 'unknown'}`;
    const failure = (message: string): RegisterPersonalAccountResult => ({
      ok: false,
      code: REGISTRATION_ERRORS.invalidRegistration,
      message
    });
    if (this.throttle.status(key).locked)
      return failure('Too many failed attempts; try again later');
    const source = await this.store.getUser(input.userId);
    if (
      !source ||
      source.status !== 'active' ||
      !(await this.store.isAccountSubjectActive(source.id))
    )
      return failure('Source identity is unavailable');
    if (
      !(await verifyPasswordDetailed(
        input.currentPassword,
        source.passwordHash,
        this.legacyPasswordPepper
      ))
    ) {
      this.throttle.recordFailure(key);
      return failure('Current password is incorrect');
    }
    if (
      await verifyPasswordDetailed(input.password, source.passwordHash, this.legacyPasswordPepper)
    )
      return failure('Choose a personal password different from the managed credential');
    this.throttle.reset(key);
    return this.createPersonalAccount(
      {
        email: source.email,
        displayName: source.displayName,
        password: input.password,
        ip: input.ip,
        deviceKey: input.deviceKey,
        userAgent: input.userAgent
      },
      { sourceUserId: source.id, verifiedPasswordHash: source.passwordHash }
    );
  }

  private async createPersonalAccount(
    input: {
      email: string;
      password: string;
      displayName?: string | undefined;
      ip: string | null;
      userAgent: string | null;
      deviceKey?: string | undefined;
    },
    participation?: CreatePersonalAccountInput['participation']
  ): Promise<RegisterPersonalAccountResult> {
    const email = normalizeEmail(input.email);
    if (!email || !email.includes('@')) {
      return {
        ok: false,
        code: REGISTRATION_ERRORS.invalidRegistration,
        message: 'A valid email address is required'
      };
    }
    const policyError = passwordPolicyError(input.password);
    if (policyError) {
      return { ok: false, code: REGISTRATION_ERRORS.invalidRegistration, message: policyError };
    }
    const tenantId = this.makeId('tnt');
    const displayName = input.displayName?.trim() || email.split('@')[0] || email;
    let user: UserRecord;
    try {
      user = await this.store.createPersonalAccount({
        tenantId,
        tenantName: displayName,
        userId: this.makeId('usr'),
        email,
        displayName,
        passwordHash: await hashPassword(input.password),
        ...(participation ? { participation } : {})
      });
    } catch (error) {
      if (error instanceof DuplicateEmailError) {
        return {
          ok: false,
          code: REGISTRATION_ERRORS.emailAlreadyRegistered,
          message: 'This email is already registered'
        };
      }
      throw error;
    }
    const sessionToken = newSessionToken();
    const session = await this.store.createSession({
      id: this.makeId('sess'),
      userId: user.id,
      tenantId: user.tenantId,
      tokenHash: hashSessionToken(sessionToken),
      rememberMe: false,
      expiresAt: new Date(this.now().getTime() + this.sessionTtlMs).toISOString(),
      ip: input.ip,
      deviceKey: input.deviceKey,
      userAgent: input.userAgent
    });
    return { ok: true, user, sessionToken, session };
  }

  /**
   * Read one user by id (E01 execution binding): the dispatch-time account
   * liveness check needs the CURRENT status of a previously authenticated
   * subject. Read-only delegation — no enumeration, no credential material.
   */
  async userById(userId: string): Promise<UserRecord | null> {
    if (!(await this.store.isAccountSubjectActive(userId))) return null;
    return this.store.getUser(userId);
  }

  async login(input: {
    email: string;
    password: string;
    rememberMe?: boolean | undefined;
    ip: string | null;
    userAgent: string | null;
    deviceKey?: string | undefined;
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
    // Check both identity candidates: an organization account must not shadow
    // a personal account's credentials. Prefer an active personal match when
    // the same password authenticates both identities.
    const candidates = await Promise.all([
      this.store.findPersonalUserByEmail(input.email),
      this.store.findUserByEmail(this.tenantId, input.email)
    ]);
    const matches = await Promise.all(
      candidates.map(async (candidate) => ({
        user: candidate,
        loginActive:
          candidate?.status === 'active' && (await this.store.isLoginSubjectActive(candidate.id)),
        verification: candidate
          ? await verifyPasswordDetailed(
              input.password,
              candidate.passwordHash,
              this.legacyPasswordPepper
            )
          : false
      }))
    );
    let match =
      matches.find((item) => item.verification && item.loginActive) ??
      matches.find((item) => item.verification);
    // Production migration preserves each tenant's credential and identity.
    // The runtime's tenant is not necessarily that user's original tenant.
    // Only explicit migration mappings participate in this compatibility
    // path; possession of the password must identify exactly one live user.
    if (!match?.loginActive && this.store.findMigratedUsersByEmail) {
      const migrated = await this.store.findMigratedUsersByEmail(input.email);
      const migratedMatches = await Promise.all(
        migrated
          .filter((candidate) => !candidates.some((existing) => existing?.id === candidate.id))
          .map(async (user) => ({
            user,
            loginActive:
              user.status === 'active' && (await this.store.isLoginSubjectActive(user.id)),
            verification: await verifyPasswordDetailed(
              input.password,
              user.passwordHash,
              this.legacyPasswordPepper
            )
          }))
      );
      const live = migratedMatches.filter((item) => item.loginActive && item.verification);
      if (live.length === 1) match = live[0];
      else if (live.length > 1) match = undefined;
      else match ??= migratedMatches.find((item) => item.verification);
    }
    const user = match?.user;
    const verification = match?.verification ?? false;
    if (!user || verification === false) {
      const failure = this.throttle.recordFailure(key);
      return {
        ok: false,
        code: IDENTITY_ERRORS.invalidCredentials,
        message: 'Invalid email or password',
        attempt: failure.attempt
      };
    }
    if (user.status !== 'active' || !(await this.store.isLoginSubjectActive(user.id))) {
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
      deviceKey: input.deviceKey,
      userAgent: input.userAgent
    });
    return { ok: true, user, sessionToken, session };
  }

  /**
   * D7 consumer deletion right: the authenticated owner erases their whole
   * personal space — user, sessions (including the calling one), bindings and
   * the tenant anchor — as one atomic store transaction. Defined ONLY for
   * kind='personal': organization tenants answer not_personal_space (the
   * concept does not exist there; tenant deletion is an operations matter,
   * not self-service). The kind proof is re-done inside the store transaction
   * so a kind change between read and write cannot slip a purge through.
   */
  async purgeOwnAccount(userId: string): Promise<PurgeOwnAccountResult> {
    const user = await this.store.getUser(userId);
    if (!user) {
      return { ok: false, code: ACCOUNT_ERRORS.notFound, message: 'User not found' };
    }
    try {
      const deletion = await this.store.purgePersonalSpace({
        tenantId: user.tenantId,
        userId: user.id,
        purgedAt: this.now().toISOString()
      });
      return deletion?.status === 'pending_bytes' ? { ok: true, deletion } : { ok: true };
    } catch (error) {
      if (error instanceof AccountClosurePendingError)
        return { ok: false, code: ACCOUNT_ERRORS.closurePending, message: error.message };
      if (error instanceof PersonalSpaceBusyError)
        return { ok: false, code: ACCOUNT_ERRORS.busy, message: error.message };
      if (error instanceof NotPersonalSpaceError) {
        return {
          ok: false,
          code: ACCOUNT_ERRORS.notPersonalSpace,
          message: 'Account deletion is available for personal spaces only'
        };
      }
      throw error;
    }
  }

  /** Resolve a bearer token to its live principal; null when not valid. */
  async resolveSession(
    token: string
  ): Promise<{ user: UserRecord; session: SessionRecord } | null> {
    const session = await this.store.getSessionByTokenHash(hashSessionToken(token));
    if (!session || session.revokedAt) return null;
    if (Date.parse(session.expiresAt) <= this.now().getTime()) return null;
    const user = await this.store.getUser(session.userId);
    if (!user || user.status !== 'active' || !(await this.store.isLoginSubjectActive(user.id)))
      return null;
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
    rememberMe = false,
    metadata?: import('./login-devices.js').LoginDeviceMetadata
  ): Promise<{ sessionToken: string; user: UserRecord } | null> {
    const user = await this.store.getUser(userId);
    if (!user || user.status !== 'active' || !(await this.store.isLoginSubjectActive(user.id)))
      return null;
    if (user.passwordChangeRequired) {
      await this.store.clearPasswordChangeRequired(user.id, this.now().toISOString());
      user.passwordChangeRequired = false;
    }
    const ttl = rememberMe ? this.rememberMeTtlMs : this.sessionTtlMs;
    const sessionToken = newSessionToken();
    await this.store.createSession({
      id: this.makeId('sess'),
      userId: user.id,
      tenantId: user.tenantId,
      tokenHash: hashSessionToken(sessionToken),
      rememberMe,
      expiresAt: new Date(this.now().getTime() + ttl).toISOString(),
      ip: metadata?.ip ?? null,
      userAgent: metadata?.userAgent ?? null,
      deviceKey: metadata?.deviceKey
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
    if (!user || !(await this.store.isLoginSubjectActive(user.id)))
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
    if (!user || !(await this.store.isLoginSubjectActive(user.id)))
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
