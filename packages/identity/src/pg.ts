import { bindLoginDevice } from './login-devices.js';
import { newEntityId } from '@keeco/ids';
import { purgePersonalBusinessData, type PersonalSpaceDeletion } from './personal-space-purge.js';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { readAuthenticatedAccount } from './account-authentication.js';
import {
  DuplicateEmailError,
  NotPersonalSpaceError,
  AccountClosurePendingError,
  PersonalSpaceProvisionError,
  normalizeEmail,
  type CreatePersonalAccountInput,
  type CreateSessionInput,
  type CreateUserInput,
  type IdentityStore,
  type PurgePersonalSpaceInput,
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

  /** Explicit password-login provisioning, separate from directory insertion. */
  protected async createPasswordAccount(client: PoolClient, input: CreateUserInput): Promise<void> {
    if (
      this.options.preMigrationProjectionWrites &&
      !(await client.query("SELECT to_regclass('identity_accounts') AS relation")).rows[0]?.relation
    )
      return;
    const accountId = newEntityId();
    await client.query('INSERT INTO identity_accounts(id) VALUES ($1)', [accountId]);
    await client.query(
      'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES ($1,$2,$3)',
      [input.id, accountId, input.tenantId]
    );
  }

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
      // This API explicitly creates a password login. Directory/member imports
      // insert projections separately and must never allocate a person's account.
      await this.createPasswordAccount(client, input);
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

  /**
   * D8 self-service registration. One transaction: advisory-lock the email
   * (serializes concurrent registrations of the same address), prove the
   * email owns no personal account yet, then insert the personal tenant
   * anchor (kind='personal' — never the provisioning upsert, which must not
   * decide kinds), the user row, the tenant_admin binding, and rewrite the
   * roles projection from the binding rows. Any failure rolls the whole
   * registration back: no half-provisioned personal spaces.
   */
  async createPersonalAccount(
    input: CreatePersonalAccountInput,
    transaction?: PoolClient
  ): Promise<UserRecord> {
    const email = normalizeEmail(input.email);
    const codes = canonicalizeCreateRoles(['tenant_admin']);
    const now = new Date().toISOString();
    const client = transaction ?? (await this.pool.connect());
    try {
      if (!transaction) await client.query('BEGIN');
      let accountId: string | undefined;
      if (input.accountAuthentication) {
        if (input.participation) throw new PersonalSpaceProvisionError('source_identity_changed');
        const account = await readAuthenticatedAccount(client, input.accountAuthentication, true);
        if (!account || account.email !== email)
          throw new PersonalSpaceProvisionError('source_identity_changed');
        accountId = account.account_id;
        const existing = await client.query(
          `SELECT 1 FROM identity_account_memberships m JOIN identity_tenants t ON t.id=m.tenant_id AND t.kind='personal' WHERE m.account_id=$1`,
          [accountId]
        );
        if (existing.rowCount) throw new PersonalSpaceProvisionError('personal_space_exists');
      }
      if (input.participation) {
        const source = await client.query<{ account_id: string; tenant_id: string }>(
          `SELECT m.account_id,m.tenant_id FROM identity_account_memberships m
           JOIN identity_accounts a ON a.id=m.account_id AND a.status='active'
           JOIN identity_users u ON u.id=m.user_id AND u.status='active'
           JOIN identity_tenants t ON t.id=u.tenant_id AND t.kind='organization' AND t.status='active' AND NOT t.sso_required
           WHERE m.user_id=$1 AND m.status='linked' AND u.password_hash=$2
           FOR UPDATE OF a`,
          [input.participation.sourceUserId, input.participation.verifiedPasswordHash]
        );
        accountId = source.rows[0]?.account_id;
        if (!accountId) throw new PersonalSpaceProvisionError('source_identity_changed');
        // Match organization governance's tenant-before-user lock order.
        const tenant = await client.query(
          `SELECT 1 FROM identity_tenants WHERE id=$1 AND kind='organization'
           AND status='active' AND NOT sso_required FOR SHARE`,
          [source.rows[0]!.tenant_id]
        );
        if (!tenant.rowCount) throw new PersonalSpaceProvisionError('source_identity_changed');
        // Lock and reread the source after acquiring the account lock. A password
        // reset, disable or unlink racing enrollment must invalidate the proof.
        const proof = await client.query(
          `SELECT 1 FROM identity_users u
           JOIN identity_account_memberships m ON m.user_id=u.id AND m.status='linked'
           JOIN identity_tenants t ON t.id=u.tenant_id AND t.kind='organization' AND t.status='active' AND NOT t.sso_required
           WHERE u.id=$1 AND u.password_hash=$2 AND u.status='active' AND m.account_id=$3
           FOR SHARE OF u,m`,
          [input.participation.sourceUserId, input.participation.verifiedPasswordHash, accountId]
        );
        if (!proof.rowCount) throw new PersonalSpaceProvisionError('source_identity_changed');
        const personal = await client.query(
          `SELECT 1 FROM identity_accounts WHERE id=$1 AND personal_enrolled_at IS NOT NULL`,
          [accountId]
        );
        if (personal.rowCount) throw new PersonalSpaceProvisionError('personal_space_exists');
      }
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `personal-register:${email}`
      ]);
      const reserved = await client.query(
        'SELECT 1 FROM identity_account_credentials WHERE email=$1 AND account_id IS DISTINCT FROM $2',
        [email, accountId ?? null]
      );
      if (reserved.rowCount) throw new DuplicateEmailError();
      const existing = await client.query(
        `SELECT u.id FROM identity_users u
         JOIN identity_tenants t ON t.id = u.tenant_id
         WHERE u.email = $1 AND t.kind = 'personal'
         LIMIT 1`,
        [email]
      );
      if (existing.rows.length > 0) throw new DuplicateEmailError();
      await client.query(
        `INSERT INTO identity_tenants (id, name, kind) VALUES ($1, $2, 'personal')`,
        [input.tenantId, input.tenantName]
      );
      const existingAccount = Boolean(accountId);
      if (!accountId) {
        accountId = newEntityId();
        await client.query('INSERT INTO identity_accounts(id) VALUES ($1)', [accountId]);
      }
      {
        await client.query(
          'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES ($1,$2,$3)',
          [input.userId, accountId, input.tenantId]
        );
        if (existingAccount)
          await client.query(
            `INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at,actor_kind,actor_subject_id)
           VALUES ($1,$2,'account.personal_space.create','account',$3,$4,now(),$5,$6)`,
            [
              input.tenantId,
              input.participation?.sourceUserId ?? null,
              accountId,
              JSON.stringify({ contextId: input.userId }),
              input.accountAuthentication ? 'account' : 'user',
              input.accountAuthentication ? accountId : input.participation!.sourceUserId
            ]
          );
      }
      await client.query(
        `INSERT INTO identity_users
           (id, tenant_id, email, display_name, status, roles, password_hash,
            password_change_required, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'active', '[]'::jsonb, $5, false, $6, $6)`,
        [input.userId, input.tenantId, email, input.displayName, input.passwordHash, now]
      );
      await client.query(
        `UPDATE identity_accounts a SET owner_user_id=$1
         FROM identity_account_memberships m WHERE m.user_id=$1 AND m.account_id=a.id`,
        [input.userId]
      );
      const bound = await client.query(
        `INSERT INTO identity_user_roles (user_id, role_id)
         SELECT $1, r.id FROM identity_roles r
         WHERE r.code = ANY($2) AND NOT r.deleted
         ON CONFLICT DO NOTHING`,
        [input.userId, [...codes]]
      );
      if (bound.rowCount !== codes.length) {
        throw new Error('role catalog changed under personal-account registration');
      }
      await client.query(
        `UPDATE identity_users u
         SET roles = COALESCE((
               SELECT jsonb_agg(r.code ORDER BY r.code)
               FROM identity_user_roles ur
               JOIN identity_roles r ON r.id = ur.role_id
               WHERE ur.user_id = u.id
             ), '[]'::jsonb)
         WHERE u.id = $1`,
        [input.userId]
      );
      const result = await client.query<UserRow>('SELECT * FROM identity_users WHERE id = $1', [
        input.userId
      ]);
      if (!transaction) await client.query('COMMIT');
      return toUser(result.rows[0]!);
    } catch (error) {
      try {
        if (!transaction) await client.query('ROLLBACK');
      } catch {
        // Connection is being discarded; the original failure is the answer.
      }
      if (isPgErrorCode(error, '23505')) throw new DuplicateEmailError();
      throw error;
    } finally {
      if (!transaction) client.release();
    }
  }

  async findPersonalUserByEmail(email: string): Promise<UserRecord | null> {
    const result = await this.pool.query<UserRow>(
      `SELECT u.* FROM identity_users u
       JOIN identity_tenants t ON t.id = u.tenant_id
       WHERE u.email = $1 AND t.kind = 'personal'
       ORDER BY u.created_at ASC
       LIMIT 1`,
      [normalizeEmail(email)]
    );
    return result.rows[0] ? toUser(result.rows[0]) : null;
  }

  async isLoginSubjectActive(id: string): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM identity_account_memberships m
      JOIN identity_accounts a ON a.id=m.account_id AND a.status='active'
      LEFT JOIN identity_tenants t ON t.id=m.tenant_id
      WHERE m.user_id=$1 AND m.status='linked' AND (m.tenant_id='' OR t.status='active')
        AND (a.owner_user_id IS DISTINCT FROM m.user_id OR a.authentication_mode='legacy')`,
      [id]
    );
    return result.rowCount === 1;
  }

  async isAccountSubjectActive(id: string): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM identity_account_memberships m
       JOIN identity_accounts a ON a.id=m.account_id AND a.status='active'
       WHERE m.user_id=$1 AND m.status='linked'`,
      [id]
    );
    return result.rows.length === 1;
  }

  async getUser(id: string): Promise<UserRecord | null> {
    const result = await this.pool.query<UserRow>('SELECT * FROM identity_users WHERE id = $1', [
      id
    ]);
    return result.rows[0] ? toUser(result.rows[0]) : null;
  }

  async findMigratedUsersByEmail(email: string): Promise<readonly UserRecord[]> {
    const result = await this.pool.query<UserRow>(
      `SELECT u.* FROM identity_users u LEFT JOIN identity_tenants t ON t.id=u.tenant_id
       WHERE u.email=$1 AND (u.tenant_id='' OR t.status='active') AND EXISTS (
         SELECT 1 FROM identity_migration_map m WHERE m.identity_user_id=u.id
       ) ORDER BY u.id`,
      [normalizeEmail(email)]
    );
    return result.rows.map(toUser);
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

  async clearPasswordChangeRequired(userId: string, updatedAt: string): Promise<void> {
    const result = await this.pool.query(
      `UPDATE identity_users
         SET password_change_required = false, updated_at = $2
       WHERE id = $1`,
      [userId, updatedAt]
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
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const owner = (
        await client.query<{ account_id: string }>(
          'SELECT a.id AS account_id FROM identity_accounts a JOIN identity_account_memberships m ON m.account_id=a.id WHERE m.user_id=$1 FOR UPDATE OF a',
          [input.userId]
        )
      ).rows[0];
      if (!owner) throw new Error('Login account missing');
      const deviceId = await bindLoginDevice(client, owner.account_id, input);
      const result = await client.query<SessionRow>(
        `INSERT INTO identity_sessions
         (id, user_id, tenant_id, token_hash, remember_me, created_at, expires_at,
          revoked_at, ip, user_agent, device_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9, $10)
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
          input.userAgent,
          deviceId
        ]
      );
      await client.query('COMMIT');
      return toSession(result.rows[0]!);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async getSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const result = await this.pool.query<SessionRow>(
      `SELECT s.* FROM identity_sessions s WHERE token_hash = $1
       AND NOT EXISTS (SELECT 1 FROM identity_login_devices d WHERE d.id=s.device_id AND d.blocked_at IS NOT NULL)`,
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

  /**
   * Delete personal business and identity records in one transaction. The
   * shared body also participates in whole-account closure, retaining durable
   * byte-cleanup receipts and the platform audit outside the deleted space.
   */
  async purgePersonalSpace(input: PurgePersonalSpaceInput): Promise<PersonalSpaceDeletion> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const deletion = await purgePersonalSpaceInTransaction(client, input);
      await client.query('COMMIT');
      return deletion;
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
}

/** Caller owns the transaction; reusable by atomic whole-account closure. */
export async function purgePersonalSpaceInTransaction(
  client: PoolClient,
  input: PurgePersonalSpaceInput
): Promise<PersonalSpaceDeletion> {
  const account = await client.query<{ id: string }>(
    `SELECT a.id FROM identity_accounts a JOIN identity_account_memberships m ON m.account_id=a.id WHERE m.user_id=$1 FOR UPDATE OF a`,
    [input.userId]
  );
  const tenant = await client.query<{ kind: string }>(
    `SELECT kind FROM identity_tenants WHERE id = $1 FOR UPDATE`,
    [input.tenantId]
  );
  if (tenant.rows[0]?.kind !== 'personal') throw new NotPersonalSpaceError(input.tenantId);
  const user = await client.query(
    `SELECT id FROM identity_users WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [input.userId, input.tenantId]
  );
  if (user.rows.length === 0) throw new Error('User not found in the personal space');
  const stranded = await client.query(
    `SELECT 1 FROM identity_account_memberships m
    JOIN identity_accounts a ON a.id=m.account_id AND a.authentication_mode='legacy'
    WHERE m.user_id=$1 AND EXISTS (SELECT 1 FROM identity_account_memberships other WHERE other.account_id=a.id AND other.user_id<>m.user_id)`,
    [input.userId]
  );
  if (stranded.rowCount) throw new AccountClosurePendingError();
  const occupants = await client.query('SELECT id FROM identity_users WHERE tenant_id=$1', [
    input.tenantId
  ]);
  if (occupants.rows.length !== 1) throw new Error('Personal space ownership is inconsistent');
  const accountId = account.rows[0]?.id ?? null;
  const deletion = await purgePersonalBusinessData(client, input.tenantId, accountId);
  // The platform-anchor audit and cleanup receipt survive the personal
  // identity rows. This entry carries IDs and time, not email/display name.
  await client.query(
    `INSERT INTO identity_audit_log
       (tenant_id, actor_user_id, action, resource_type, resource_id, payload, created_at)
     VALUES ('', $1, 'personal_space.purged', 'tenant', $2, $3, $4)`,
    [
      input.userId,
      input.tenantId,
      JSON.stringify({ tenantId: input.tenantId, userId: input.userId, accountId }),
      input.purgedAt
    ]
  );
  await client.query(`DELETE FROM identity_audit_log WHERE tenant_id = $1`, [input.tenantId]);
  await client.query(`DELETE FROM identity_sessions WHERE user_id = $1`, [input.userId]);
  await client.query(`DELETE FROM identity_external_identities WHERE identity_user_id = $1`, [
    input.userId
  ]);
  // The migration map is the re-runnable legacy-import audit trail: keep
  // the row, detach the pointer (the column is nullable by design).
  await client.query(
    `UPDATE identity_migration_map SET identity_user_id = NULL WHERE identity_user_id = $1`,
    [input.userId]
  );
  await client.query(`DELETE FROM identity_service_accounts WHERE tenant_id = $1`, [
    input.tenantId
  ]);
  await client.query(`DELETE FROM identity_tenant_role_assignments WHERE tenant_id = $1`, [
    input.tenantId
  ]);
  await client.query(`DELETE FROM identity_tenant_roles WHERE tenant_id = $1`, [input.tenantId]);
  await client.query(`DELETE FROM identity_user_roles WHERE user_id = $1`, [input.userId]);
  await client.query(`DELETE FROM tenant_quotas WHERE tenant_id = $1`, [input.tenantId]);
  await client.query(`DELETE FROM enterprise_codes WHERE tenant_id = $1`, [input.tenantId]);
  await client.query(`DELETE FROM identity_users WHERE id = $1`, [input.userId]);
  await client.query(`DELETE FROM identity_tenants WHERE id = $1 AND kind = 'personal'`, [
    input.tenantId
  ]);
  return deletion;
}
