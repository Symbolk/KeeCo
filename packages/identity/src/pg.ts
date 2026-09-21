import type { Pool, QueryResultRow } from 'pg';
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
import { canonicalRoleCode, isKnownRoleCode } from './role-directory.js';

/**
 * Role codes rejected at user-creation time: unknown codes would either fail
 * the binding insert below or — in the pre-migration fallback — silently
 * persist as projection entries the directory never granted. Both are
 * fail-closed instead.
 */
export class InvalidRolesError extends Error {
  constructor(readonly unknownRoles: readonly string[]) {
    super(`Unknown role codes: ${unknownRoles.join(', ')}`);
    this.name = 'InvalidRolesError';
  }
}

/**
 * Canonicalize creation roles exactly like the directory: `employee` maps to
 * `member`, duplicates collapse, and every resulting code must be a known
 * catalog code. The projection and the bindings are built from this one list,
 * so they cannot disagree.
 */
function canonicalizeCreateRoles(roles: readonly string[]): string[] {
  const codes = [...new Set(roles.map(canonicalRoleCode))];
  const unknown = codes.filter((code) => !isKnownRoleCode(code));
  if (unknown.length > 0) throw new InvalidRolesError(unknown);
  return codes;
}

interface UserRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  email: string;
  display_name: string;
  status: UserStatus;
  roles: unknown;
  password_hash: string;
  password_change_required: boolean;
  created_at: Date;
  updated_at: Date;
}

interface SessionRow extends QueryResultRow {
  id: string;
  user_id: string;
  tenant_id: string;
  token_hash: string;
  remember_me: boolean;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  ip: string | null;
  user_agent: string | null;
}

function toUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    email: row.email,
    displayName: row.display_name,
    status: row.status,
    roles: Array.isArray(row.roles) ? (row.roles as string[]) : [],
    passwordHash: row.password_hash,
    passwordChangeRequired: row.password_change_required,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}

function toSession(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    tenantId: row.tenant_id,
    tokenHash: row.token_hash,
    rememberMe: row.remember_me,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    ip: row.ip,
    userAgent: row.user_agent
  };
}

function isPgErrorCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code;
}

function mentionsRelation(error: unknown, relation: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { message?: unknown }).message === 'string' &&
    (error as { message: string }).message.includes(relation)
  );
}

/**
 * Explicit opt-ins for PgIdentityStore. Nothing here is a default: each flag
 * names a narrow, reviewed window and stays off in normal application wiring.
 */
export interface PgIdentityStoreOptions {
  /**
   * Pre-migration projection writes, for reviewed migration entrypoints ONLY
   * (candidate-schema rehearsal, controlled legacy import). When explicitly
   * true, createUser MAY fall back to a projection-only write when — and only
   * when — PostgreSQL answers with a pre-migration signature: 42P01 naming
   * identity_user_roles (the directory tables are not applied yet), or 42703
   * naming identity_tenants (pre-0040 schema: the anchor upsert's status
   * column does not exist yet, so it fails ahead of the bindings). DEFAULT
   * FALSE: with the flag off, the same database condition is a hard error. A missing table in production must
   * fail loudly, never silently behave like an old version. The fallback
   * stores the same canonicalized codes the bindings would have (the
   * candidate backfill materializes exactly that projection), and the
   * permission service never reads the projection — so even in the window
   * there is no second writable authority and no platform-role escalation.
   */
  readonly preMigrationProjectionWrites?: boolean;
}

/** PostgreSQL-backed identity store; the durable authority for users/sessions. */
export class PgIdentityStore implements IdentityStore {
  constructor(
    private readonly pool: Pool,
    private readonly options: PgIdentityStoreOptions = {}
  ) {}

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    const email = normalizeEmail(input.email);
    // Strict, code-level validation BEFORE any SQL: unknown codes are never
    // written — neither as bindings (which would fail short) nor as
    // projection entries the directory never granted.
    const codes = canonicalizeCreateRoles(input.roles);
    try {
      return await this.createUserWithBindings(input, email, codes);
    } catch (error) {
      if (error instanceof InvalidRolesError) throw error;
      if (isPgErrorCode(error, '23505')) throw new DuplicateEmailError();
      // EXPLICIT narrow mode only (reviewed migration entrypoints): the same
      // pre-migration signature is a hard error for every default-constructed
      // store. Any other failure propagates unchanged in both modes.
      // Signatures: 42P01 naming identity_user_roles (directory tables not
      // applied yet), or 42703 naming identity_tenants (pre-0040 schema: the
      // tenant table exists but the status column the anchor upsert writes is
      // a 0040 addition, so the anchor fails before the bindings do).
      if (
        this.options.preMigrationProjectionWrites === true &&
        ((isPgErrorCode(error, '42P01') && mentionsRelation(error, 'identity_user_roles')) ||
          (isPgErrorCode(error, '42703') && mentionsRelation(error, 'identity_tenants')))
      ) {
        return this.createUserProjectionOnly(input, email, codes);
      }
      throw error;
    }
  }

  /**
   * Single transaction: tenant anchor + user row + direct role bindings, then
   * the projection is REWRITTEN from the binding rows. Roles are
   * pre-canonicalized, so a short binding insert (catalog drift between
   * validation and insert) fails the rowCount guard and rolls the whole
   * create back.
   *
   * Round 23 (provisioning ↔ directory sync): the tenant anchor upsert keeps
   * the directory able to judge the very first authorize() for a user of a
   * tenant no identity_tenants row exists for yet — without it the decision
   * is deny(unknown_tenant) (the directory store never seeds lazily; the
   * 0040 comment's "repository seeds lazily" describes the legacy Go
   * repository, not this port). ON CONFLICT DO NOTHING never overwrites an
   * existing row, so a suspended tenant stays suspended. The '' platform
   * anchor is structurally excluded (0040 rule 2: no tenant row exists or is
   * created for '').
   */
  private async createUserWithBindings(
    input: CreateUserInput,
    email: string,
    codes: readonly string[]
  ): Promise<UserRecord> {
    const now = new Date().toISOString();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (input.tenantId !== '') {
        await client.query(
          `INSERT INTO identity_tenants (id, name, status)
           VALUES ($1, $1, 'active')
           ON CONFLICT (id) DO NOTHING`,
          [input.tenantId]
        );
      }
      await client.query(
        `INSERT INTO identity_users
           (id, tenant_id, email, display_name, status, roles, password_hash,
            password_change_required, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'active', $5, $6, $7, $8, $8)`,
        [
          input.id,
          input.tenantId,
          email,
          input.displayName,
          JSON.stringify([...codes]),
          input.passwordHash,
          input.passwordChangeRequired ?? false,
          now
        ]
      );
      if (codes.length > 0) {
        const bound = await client.query(
          `INSERT INTO identity_user_roles (user_id, role_id)
           SELECT $1, r.id FROM identity_roles r
           WHERE r.code = ANY($2) AND NOT r.deleted
           ON CONFLICT DO NOTHING`,
          [input.id, [...codes]]
        );
        if (bound.rowCount !== codes.length) {
          throw new Error('role catalog changed under user creation');
        }
      }
      // The projection is derived from the binding rows, never from the
      // input — same rule as every later replaceUserRoles.
      await client.query(
        `UPDATE identity_users u
         SET roles = COALESCE((
               SELECT jsonb_agg(r.code ORDER BY r.code)
               FROM identity_user_roles ur
               JOIN identity_roles r ON r.id = ur.role_id
               WHERE ur.user_id = u.id
             ), '[]'::jsonb)
         WHERE u.id = $1`,
        [input.id]
      );
      const result = await client.query<UserRow>('SELECT * FROM identity_users WHERE id = $1', [
        input.id
      ]);
      await client.query('COMMIT');
      return toUser(result.rows[0]!);
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Connection is being discarded; the original failure is the answer.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Pre-migration fallback (42P01 on identity_user_roles only): creates the
   * user with the same canonicalized codes; the migration's backfill turns
   * the projection into bindings and the reconciliation view reports drift.
   */
  private async createUserProjectionOnly(
    input: CreateUserInput,
    email: string,
    codes: readonly string[]
  ): Promise<UserRecord> {
    const now = new Date().toISOString();
    const result = await this.pool.query<UserRow>(
      `INSERT INTO identity_users
         (id, tenant_id, email, display_name, status, roles, password_hash,
          password_change_required, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'active', $5, $6, $7, $8, $8)
       RETURNING *`,
      [
        input.id,
        input.tenantId,
        email,
        input.displayName,
        JSON.stringify([...codes]),
        input.passwordHash,
        input.passwordChangeRequired ?? false,
        now
      ]
    );
    return toUser(result.rows[0]!);
  }

  async findUserByEmail(tenantId: string, email: string): Promise<UserRecord | null> {
    const result = await this.pool.query<UserRow>(
      'SELECT * FROM identity_users WHERE tenant_id = $1 AND email = $2',
      [tenantId, normalizeEmail(email)]
    );
    return result.rows[0] ? toUser(result.rows[0]) : null;
  }

  async getUser(id: string): Promise<UserRecord | null> {
    const result = await this.pool.query<UserRow>('SELECT * FROM identity_users WHERE id = $1', [
      id
    ]);
    return result.rows[0] ? toUser(result.rows[0]) : null;
  }

  async updatePassword(userId: string, passwordHash: string, updatedAt: string): Promise<void> {
    const result = await this.pool.query(
      `UPDATE identity_users
         SET password_hash = $2, password_change_required = false, updated_at = $3
       WHERE id = $1`,
      [userId, passwordHash, updatedAt]
    );
    if (result.rowCount === 0) throw new Error('User not found');
  }

  async setUserStatus(userId: string, status: UserStatus, updatedAt: string): Promise<void> {
    const result = await this.pool.query(
      'UPDATE identity_users SET status = $2, updated_at = $3 WHERE id = $1',
      [userId, status, updatedAt]
    );
    if (result.rowCount === 0) throw new Error('User not found');
  }

  async listUsers(tenantId: string): Promise<UserRecord[]> {
    const result = await this.pool.query<UserRow>(
      'SELECT * FROM identity_users WHERE tenant_id = $1 ORDER BY created_at ASC',
      [tenantId]
    );
    return result.rows.map(toUser);
  }

  async createSession(input: CreateSessionInput): Promise<SessionRecord> {
    const result = await this.pool.query<SessionRow>(
      `INSERT INTO identity_sessions
         (id, user_id, tenant_id, token_hash, remember_me, created_at, expires_at,
          revoked_at, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9)
       RETURNING *`,
      [
        input.id,
        input.userId,
        input.tenantId,
        input.tokenHash,
        input.rememberMe,
        new Date().toISOString(),
        input.expiresAt,
        input.ip,
        input.userAgent
      ]
    );
    return toSession(result.rows[0]!);
  }

  async getSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const result = await this.pool.query<SessionRow>(
      'SELECT * FROM identity_sessions WHERE token_hash = $1',
      [tokenHash]
    );
    return result.rows[0] ? toSession(result.rows[0]) : null;
  }

  async revokeSession(id: string, revokedAt: string): Promise<void> {
    await this.pool.query(
      'UPDATE identity_sessions SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL',
      [id, revokedAt]
    );
  }

  async revokeOtherSessions(
    userId: string,
    exceptSessionId: string,
    revokedAt: string
  ): Promise<void> {
    await this.pool.query(
      `UPDATE identity_sessions SET revoked_at = $3
       WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
      [userId, exceptSessionId, revokedAt]
    );
  }
}
