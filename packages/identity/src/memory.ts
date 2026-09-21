import {
  DuplicateEmailError,
  normalizeEmail,
  type CreateSessionInput,
  type CreateUserInput,
  type IdentityStore,
  type SessionRecord,
  type UserRecord,
  type UserStatus
} from './store.js';

/**
 * Round 23 (provisioning ↔ directory sync) options: with
 * `provisionTenantAnchors`, createUser records a tenant anchor for the
 * directory to read — the twin of the identity_tenants upsert inside the
 * PostgreSQL store's createUser transaction. Opt-in because the default
 * memory directory keeps the pinned P01b fail-closed semantics: a tenant no
 * status row exists for is unknown, never assumed active.
 */
export interface InMemoryIdentityStoreOptions {
  provisionTenantAnchors?: boolean;
}

/**
 * Single-node in-memory store — the no-database development backend.
 *
 * P01b: direct role bindings are the durable authority (one map per user);
 * `UserRecord.roles` is a compatibility projection rewritten in the same
 * synchronous step as the bindings, mirroring the PostgreSQL store where the
 * projection column is updated in the same transaction as the binding rows.
 */
export class InMemoryIdentityStore implements IdentityStore {
  private readonly users = new Map<string, UserRecord>();
  private readonly sessions = new Map<string, SessionRecord>();
  /** userId → direct role-code bindings (the authority). */
  private readonly roleBindings = new Map<string, string[]>();
  /** Tenants a provisioning path registered ('' is structurally excluded). */
  private readonly tenantAnchors = new Set<string>();
  private readonly provisionTenantAnchors: boolean;

  constructor(options: InMemoryIdentityStoreOptions = {}) {
    this.provisionTenantAnchors = options.provisionTenantAnchors ?? false;
  }

  /** Whether a provisioning create registered this tenant. Never ''. */
  hasTenantAnchor(tenantId: string): boolean {
    return tenantId !== '' && this.tenantAnchors.has(tenantId);
  }

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    const email = normalizeEmail(input.email);
    for (const user of this.users.values()) {
      if (user.tenantId === input.tenantId && user.email === email) throw new DuplicateEmailError();
    }
    const now = new Date().toISOString();
    const roles = [...input.roles];
    const user: UserRecord = {
      ...input,
      email,
      status: 'active',
      roles: [...roles],
      passwordChangeRequired: input.passwordChangeRequired ?? false,
      createdAt: now,
      updatedAt: now
    };
    this.users.set(user.id, user);
    this.roleBindings.set(user.id, [...roles]);
    if (this.provisionTenantAnchors && user.tenantId !== '') {
      this.tenantAnchors.add(user.tenantId);
    }
    return { ...user, roles: [...user.roles] };
  }

  async findUserByEmail(tenantId: string, email: string): Promise<UserRecord | null> {
    const normalized = normalizeEmail(email);
    for (const user of this.users.values()) {
      if (user.tenantId === tenantId && user.email === normalized)
        return { ...user, roles: [...user.roles] };
    }
    return null;
  }

  async getUser(id: string): Promise<UserRecord | null> {
    const user = this.users.get(id);
    return user ? { ...user, roles: [...user.roles] } : null;
  }

  async updatePassword(userId: string, passwordHash: string, updatedAt: string): Promise<void> {
    const user = this.users.get(userId);
    if (!user) throw new Error('User not found');
    this.users.set(userId, {
      ...user,
      passwordHash,
      passwordChangeRequired: false,
      updatedAt
    });
  }

  async setUserStatus(userId: string, status: UserStatus, updatedAt: string): Promise<void> {
    const user = this.users.get(userId);
    if (!user) throw new Error('User not found');
    this.users.set(userId, { ...user, status, updatedAt });
  }

  async listUsers(tenantId: string): Promise<UserRecord[]> {
    return [...this.users.values()]
      .filter((user) => user.tenantId === tenantId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((user) => ({ ...user, roles: [...user.roles] }));
  }

  async createSession(input: CreateSessionInput): Promise<SessionRecord> {
    const session: SessionRecord = {
      ...input,
      createdAt: new Date().toISOString(),
      revokedAt: null
    };
    this.sessions.set(session.id, session);
    return { ...session };
  }

  async getSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    for (const session of this.sessions.values()) {
      if (session.tokenHash === tokenHash) return { ...session };
    }
    return null;
  }

  async revokeSession(id: string, revokedAt: string): Promise<void> {
    const session = this.sessions.get(id);
    if (session) this.sessions.set(id, { ...session, revokedAt });
  }

  async revokeOtherSessions(
    userId: string,
    exceptSessionId: string,
    revokedAt: string
  ): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.userId === userId && session.id !== exceptSessionId && !session.revokedAt) {
        this.sessions.set(session.id, { ...session, revokedAt });
      }
    }
  }

  // ---- Role bindings (P01b additive surface; not part of IdentityStore) ----

  /** Direct binding codes of a user; empty when the user never had bindings. */
  getUserRoleCodes(userId: string): string[] {
    return [...(this.roleBindings.get(userId) ?? [])];
  }

  /**
   * Replace the direct bindings and rewrite the `roles` projection in the
   * same synchronous step. Throws when the user does not exist so callers
   * cannot create bindings for unknown subjects.
   */
  applyUserRoleCodes(userId: string, codes: readonly string[]): void {
    const user = this.users.get(userId);
    if (!user) throw new Error('User not found');
    this.roleBindings.set(userId, [...codes]);
    this.users.set(userId, { ...user, roles: [...codes], updatedAt: new Date().toISOString() });
  }
}
