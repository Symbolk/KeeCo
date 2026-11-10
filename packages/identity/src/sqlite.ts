import type { PersonalSpaceDeletion } from './personal-space-purge.js';
import { newEntityId } from '@keeco/ids';
import { canonicalizeCreateRoles } from './pg.js';
import type { AccountAuthentication } from './account-authentication.js';
import {
  AccountClosurePendingError,
  DuplicateEmailError,
  NotPersonalSpaceError,
  PersonalSpaceProvisionError,
  normalizeEmail,
  type IdentityStore,
  type PurgePersonalSpaceInput,
  type CreatePersonalAccountInput,
  type CreateUserInput,
  type UserRecord,
  type UserStatus
} from './store.js';
import type {
  SqliteOwnerDatabase,
  SqliteOwnerResult,
  SqliteOwnerStatement
} from './account-store-sqlite.js';
import { applyIdentitySqliteMigrations } from './sqlite-schema.js';

/**
 * SQLite-backed IdentityStore for the local (no-PostgreSQL) authority (T04).
 * Same use cases as PgIdentityStore, expressed as single atomic batches on the
 * one owner database: PG's callback transactions become `transaction([...])`
 * batches, its advisory locks become `coordinate()` keys, and its
 * rowCount/FOR UPDATE revalidation becomes in-batch `expectRows` CAS guards.
 * The role canonicalization and every error type are the SAME objects the PG
 * path uses — one authority, two backends, identical observable behavior.
 */
export class SqliteIdentityStore implements IdentityStore {
  private constructor(private readonly db: SqliteOwnerDatabase) {}

  /** Applies the identity domain migrations (v1+v2), then returns the store. */
  static async open(db: SqliteOwnerDatabase): Promise<SqliteIdentityStore> {
    await applyIdentitySqliteMigrations(db);
    return new SqliteIdentityStore(db);
  }

  // ------------------------------------------------------------------ reads

  private toUser(row: Record<string, string | number | null | Uint8Array>): UserRecord {
    return {
      id: String(row['id']),
      tenantId: String(row['tenant_id']),
      email: String(row['email']),
      displayName: String(row['display_name']),
      status: String(row['status']) as UserStatus,
      roles: JSON.parse(String(row['roles'] ?? '[]')) as string[],
      passwordHash: String(row['password_hash']),
      passwordChangeRequired: Number(row['password_change_required']) === 1,
      createdAt: String(row['created_at']),
      updatedAt: String(row['updated_at'])
    };
  }

  private async firstRow(sql: string, params?: (string | number | null)[]) {
    return (await this.db.query(sql, params)).rows[0];
  }

  async getUser(id: string): Promise<UserRecord | null> {
    const row = await this.firstRow('SELECT * FROM identity_users WHERE id=?', [id]);
    return row ? this.toUser(row) : null;
  }

  async findUserByEmail(tenantId: string, email: string): Promise<UserRecord | null> {
    const row = await this.firstRow('SELECT * FROM identity_users WHERE tenant_id=? AND email=?', [
      tenantId,
      normalizeEmail(email)
    ]);
    return row ? this.toUser(row) : null;
  }

  async findPersonalUserByEmail(email: string): Promise<UserRecord | null> {
    const row = await this.firstRow(
      `SELECT u.* FROM identity_users u
       JOIN identity_tenants t ON t.id = u.tenant_id
       WHERE u.email = ? AND t.kind = 'personal'
       ORDER BY u.created_at ASC LIMIT 1`,
      [normalizeEmail(email)]
    );
    return row ? this.toUser(row) : null;
  }

  async isAccountSubjectActive(id: string): Promise<boolean> {
    const row = await this.firstRow(
      `SELECT 1 FROM identity_account_memberships m
       JOIN identity_accounts a ON a.id=m.account_id AND a.status='active'
       WHERE m.user_id=? AND m.status='linked'`,
      [id]
    );
    return row !== undefined;
  }

  async listUsers(tenantId: string): Promise<UserRecord[]> {
    const result: SqliteOwnerResult = await this.db.query(
      'SELECT * FROM identity_users WHERE tenant_id=? ORDER BY created_at ASC',
      [tenantId]
    );
    return result.rows.map((row) => this.toUser(row));
  }

  // ----------------------------------------------------------------- writes

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    // Unknown codes are never written — same code-level gate as PG.
    const codes = canonicalizeCreateRoles(input.roles);
    const email = normalizeEmail(input.email);
    const now = new Date().toISOString();
    const accountId = newEntityId();
    const statements: SqliteOwnerStatement[] = [];
    if (input.tenantId !== '') {
      statements.push({
        sql: "INSERT INTO identity_tenants(id,name,kind,status,created_at) VALUES (?,?,'organization','active',?) ON CONFLICT(id) DO NOTHING",
        params: [input.tenantId, input.tenantId, now]
      });
    }
    // This API explicitly creates a password login; directory/member imports
    // never allocate a person's account (same rule as PG). Referenced rows
    // first — SQLite checks foreign keys per statement inside the batch.
    statements.push(
      {
        sql: "INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,password_change_required,created_at,updated_at) VALUES (?,?,?,?,'active','[]',?,?,?,?)",
        params: [
          input.id,
          input.tenantId,
          email,
          input.displayName,
          input.passwordHash,
          input.passwordChangeRequired ? 1 : 0,
          now,
          now
        ]
      },
      {
        sql: "INSERT INTO identity_accounts(id,authentication_mode,owner_user_id,status,created_at) VALUES (?,'account',?,'active',?)",
        params: [accountId, input.id, now]
      },
      {
        sql: 'INSERT INTO identity_account_credentials(account_id,email,display_name,password_hash,version,created_at,updated_at) VALUES (?,?,?,?,1,?,?)',
        params: [accountId, email, input.displayName, input.passwordHash, now, now]
      },
      {
        sql: "INSERT INTO identity_account_memberships(id,user_id,account_id,tenant_id,status,created_at) VALUES (?,?,?,?,'linked',?)",
        params: [newEntityId(), input.id, accountId, input.tenantId, now]
      }
    );
    this.appendRoleBindings(statements, input.id, codes);
    try {
      await this.db.transaction(statements);
    } catch (error) {
      if (isUniqueViolation(error, 'identity_users')) throw new DuplicateEmailError();
      if (isUniqueViolation(error, 'identity_account_credentials')) throw new DuplicateEmailError();
      throw error;
    }
    const created = await this.getUser(input.id);
    if (!created) throw new Error('created user not found');
    return created;
  }

  /**
   * D8 self-service registration on the local authority. The email advisory
   * lock becomes `coordinate('personal-register:<email>')`; the verified
   * account session is re-checked from the owner's own rows inside the same
   * coordination window; everything else is one atomic batch.
   */
  async createPersonalAccount(input: CreatePersonalAccountInput): Promise<UserRecord> {
    if (!input.accountAuthentication || input.participation) {
      throw new PersonalSpaceProvisionError('source_identity_changed');
    }
    const email = normalizeEmail(input.email);
    const codes = canonicalizeCreateRoles(['tenant_admin']);
    const now = new Date().toISOString();
    return this.db.coordinate(`personal-register:${email}`, async () => {
      const account = await this.readAuthenticatedAccount(input.accountAuthentication!);
      if (!account || account.email !== email) {
        throw new PersonalSpaceProvisionError('source_identity_changed');
      }
      const reserved = await this.firstRow(
        'SELECT 1 FROM identity_account_credentials WHERE email=? AND account_id IS NOT ?',
        [email, account.accountId]
      );
      if (reserved) throw new DuplicateEmailError();
      const existing = await this.firstRow(
        `SELECT u.id FROM identity_users u
         JOIN identity_tenants t ON t.id = u.tenant_id
         WHERE u.email = ? AND t.kind = 'personal' LIMIT 1`,
        [email]
      );
      if (existing) throw new DuplicateEmailError();
      const owned = await this.firstRow(
        `SELECT 1 FROM identity_account_memberships m
         JOIN identity_tenants t ON t.id=m.tenant_id AND t.kind='personal'
         WHERE m.account_id=?`,
        [account.accountId]
      );
      if (owned) throw new PersonalSpaceProvisionError('personal_space_exists');
      const statements: SqliteOwnerStatement[] = [
        {
          sql: "INSERT INTO identity_tenants(id,name,kind,status,created_at) VALUES (?,?,'personal','active',?)",
          params: [input.tenantId, input.tenantName, now]
        },
        {
          sql: "INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,password_change_required,created_at,updated_at) VALUES (?,?,?,?,'active','[]',?,0,?,?)",
          params: [
            input.userId,
            input.tenantId,
            email,
            input.displayName,
            input.passwordHash,
            now,
            now
          ]
        },
        {
          sql: "INSERT INTO identity_account_memberships(id,user_id,account_id,tenant_id,status,created_at) VALUES (?,?,?,?,'linked',?)",
          params: [newEntityId(), input.userId, account.accountId, input.tenantId, now]
        },
        {
          sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at,actor_kind,actor_subject_id) VALUES (?,NULL,'account.personal_space.create','account',?,?,?,'account',?)",
          params: [
            input.tenantId,
            account.accountId,
            JSON.stringify({ contextId: input.userId }),
            now,
            account.accountId
          ]
        },
        {
          sql: 'UPDATE identity_accounts SET owner_user_id=? WHERE id=?',
          params: [input.userId, account.accountId]
        }
      ];
      this.appendRoleBindings(statements, input.userId, codes);
      try {
        await this.db.transaction(statements);
      } catch (error) {
        if (
          isUniqueViolation(error, 'identity_users') ||
          isUniqueViolation(error, 'identity_account_credentials')
        ) {
          throw new DuplicateEmailError();
        }
        throw error;
      }
      const created = await this.getUser(input.userId);
      if (!created) throw new Error('created personal user not found');
      return created;
    });
  }

  /** readAuthenticatedAccount, translated to the owner's rows. */
  private async readAuthenticatedAccount(source: AccountAuthentication): Promise<{
    accountId: string;
    email: string;
  } | null> {
    const row = await this.firstRow(
      `SELECT c.account_id,c.email FROM identity_account_sessions s
       JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version
       JOIN identity_accounts a ON a.id=c.account_id AND a.status='active' AND a.authentication_mode='account'
       WHERE s.id=? AND s.account_id=? AND s.revoked_at IS NULL AND s.expires_at>?
       AND NOT EXISTS (SELECT 1 FROM identity_login_devices d WHERE d.id=s.device_id AND d.blocked_at IS NOT NULL)`,
      [source.sessionId, source.accountId, new Date().toISOString()]
    );
    return row ? { accountId: String(row['account_id']), email: String(row['email']) } : null;
  }

  /** Binding insert + projection rewrite, derived from binding rows only. */
  private appendRoleBindings(
    statements: SqliteOwnerStatement[],
    userId: string,
    codes: readonly string[]
  ): void {
    if (codes.length > 0) {
      statements.push({
        sql: `INSERT INTO identity_user_roles(user_id,role_id) SELECT ?,r.id FROM identity_roles r WHERE r.code IN (${codes
          .map(() => '?')
          .join(',')}) AND r.deleted=0 ON CONFLICT DO NOTHING`,
        params: [userId, ...codes],
        expectRows: codes.length
      });
    }
    statements.push({
      sql: "UPDATE identity_users SET roles=COALESCE((SELECT json_group_array(code) FROM (SELECT r.code FROM identity_user_roles ur JOIN identity_roles r ON r.id=ur.role_id WHERE ur.user_id=? ORDER BY r.code)),'[]') WHERE id=?",
      params: [userId, userId]
    });
  }

  async updatePassword(userId: string, passwordHash: string, updatedAt: string): Promise<void> {
    await this.db.transaction([
      {
        sql: 'UPDATE identity_users SET password_hash=?,password_change_required=0,updated_at=? WHERE id=?',
        params: [passwordHash, updatedAt, userId],
        expectRows: 1
      }
    ]);
  }

  async clearPasswordChangeRequired(userId: string, updatedAt: string): Promise<void> {
    await this.db.transaction([
      {
        sql: 'UPDATE identity_users SET password_change_required=0,updated_at=? WHERE id=?',
        params: [updatedAt, userId],
        expectRows: 1
      }
    ]);
  }

  async setUserStatus(userId: string, status: UserStatus, updatedAt: string): Promise<void> {
    await this.db.transaction([
      {
        sql: 'UPDATE identity_users SET status=?,updated_at=? WHERE id=?',
        params: [status, updatedAt, userId],
        expectRows: 1
      }
    ]);
  }

  async revokeSession(id: string, revokedAt: string): Promise<void> {
    await this.db.transaction([
      {
        sql: 'UPDATE identity_sessions SET revoked_at=? WHERE id=? AND revoked_at IS NULL',
        params: [revokedAt, id]
      }
    ]);
  }

  async revokeOtherSessions(
    userId: string,
    exceptSessionId: string,
    revokedAt: string
  ): Promise<void> {
    await this.db.transaction([
      {
        sql: 'UPDATE identity_sessions SET revoked_at=? WHERE user_id=? AND id<>? AND revoked_at IS NULL',
        params: [revokedAt, userId, exceptSessionId]
      }
    ]);
  }

  /**
   * D7 purge on the local authority — identity-domain tables only (the same
   * scope boundary as PG slice E; the identity schema owns no business bytes
   * locally, so the deletion completes with no pending byte cleanup). The
   * platform-anchor audit row survives the purged space, exactly like PG.
   */
  async purgePersonalSpace(input: PurgePersonalSpaceInput): Promise<PersonalSpaceDeletion> {
    const tenant = await this.firstRow('SELECT kind FROM identity_tenants WHERE id=?', [
      input.tenantId
    ]);
    if (String(tenant?.['kind'] ?? '') !== 'personal')
      throw new NotPersonalSpaceError(input.tenantId);
    const user = await this.firstRow('SELECT id FROM identity_users WHERE id=? AND tenant_id=?', [
      input.userId,
      input.tenantId
    ]);
    if (!user) throw new Error('User not found in the personal space');
    const occupants = await this.db.query('SELECT id FROM identity_users WHERE tenant_id=?', [
      input.tenantId
    ]);
    if (occupants.rows.length !== 1) throw new Error('Personal space ownership is inconsistent');
    const membership = await this.firstRow(
      'SELECT account_id FROM identity_account_memberships WHERE user_id=? LIMIT 1',
      [input.userId]
    );
    const accountId = membership ? String(membership['account_id']) : null;
    // Local accounts are single-member by construction; a stranded shared
    // legacy account cannot exist here, but the guard stays for parity.
    const stranded = await this.firstRow(
      `SELECT 1 FROM identity_account_memberships m WHERE m.user_id=? AND EXISTS (
         SELECT 1 FROM identity_account_memberships other
         WHERE other.account_id=m.account_id AND other.user_id<>m.user_id)`,
      [input.userId]
    );
    if (stranded) throw new AccountClosurePendingError();
    await this.db.transaction([
      {
        sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) VALUES ('',?,'personal_space.purged','tenant',?,?,?)",
        params: [
          input.userId,
          input.tenantId,
          JSON.stringify({ tenantId: input.tenantId, userId: input.userId, accountId }),
          input.purgedAt
        ]
      },
      { sql: 'DELETE FROM identity_audit_log WHERE tenant_id=?', params: [input.tenantId] },
      { sql: 'DELETE FROM identity_sessions WHERE user_id=?', params: [input.userId] },
      {
        sql: 'DELETE FROM identity_tenant_role_assignments WHERE tenant_id=?',
        params: [input.tenantId]
      },
      { sql: 'DELETE FROM identity_tenant_roles WHERE tenant_id=?', params: [input.tenantId] },
      { sql: 'DELETE FROM identity_user_roles WHERE user_id=?', params: [input.userId] },
      // FK-safe ordering for the local schema: the membership and the account
      // owner pointer must go before the user/tenant rows they reference.
      { sql: 'DELETE FROM identity_account_memberships WHERE user_id=?', params: [input.userId] },
      {
        sql: 'UPDATE identity_accounts SET owner_user_id=NULL WHERE owner_user_id=?',
        params: [input.userId]
      },
      { sql: 'DELETE FROM identity_users WHERE id=?', params: [input.userId] },
      {
        sql: "DELETE FROM identity_tenants WHERE id=? AND kind='personal'",
        params: [input.tenantId]
      }
    ]);
    return { id: newEntityId(), status: 'completed' };
  }
}

function isUniqueViolation(error: unknown, table: string): boolean {
  return (
    error instanceof Error &&
    error.message.includes('UNIQUE constraint failed') &&
    error.message.includes(table)
  );
}
