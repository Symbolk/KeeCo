import { newEntityId } from '@keeco/ids';
import {
  LoginDeviceError,
  describeLoginDevice,
  type LoginDeviceView
} from './login-device-contract.js';
import {
  AccountIdentityError,
  type AccountLogin,
  type AccountOwnerUserView,
  type AccountPrincipal
} from './account-contract.js';
import {
  assertIdentityCryptoShape,
  requireDefaultIdentityCrypto,
  type IdentityCryptoPort
} from './platform-crypto.js';
import type { AccountIdentityStorePort, AccountUseCaseMetadata } from './account-store.js';
import { applyIdentitySqliteMigrations } from './sqlite-schema.js';

/**
 * Neutral module (mobile shared-portability slice, 2026-10-22): this file's
 * import closure is deliberately free of Node builtins, `pg` and Cordis, so
 * the portable subpath (`@keeco/identity/portable`) can bundle it for a
 * non-Node trusted runtime. Session token hashing and minting go through the
 * injectable `IdentityCryptoPort` (same semantics as the Node barrel's
 * node:crypto defaults: sha256 hex, 32-byte base64url); Node consumers keep
 * that behavior via the process default the barrel installs, mobile hosts
 * pass their native crypto explicitly.
 */

/**
 * Structural view of the single SQLite owner (`@keeco/storage` SqliteDatabase).
 * Declared locally so the identity package carries no dependency edge to the
 * storage package: the local composition root passes its real owner instance,
 * which satisfies this interface structurally — the same object, one owner,
 * one command queue (interfaces.md §0/§2). The full portable contract —
 * including close/beforeClose lifecycle, for hosts that supply their own
 * SQLite binding (E 批 mobile/restricted-device drivers) — is
 * `SqliteDriverPort` in @keeco/storage driver.ts; this interface is its
 * domain-consumer subset.
 */
export interface SqliteOwnerStatement {
  sql: string;
  params?: readonly (string | number | null | Uint8Array)[];
  expectRows?: number;
  script?: boolean;
}
export interface SqliteOwnerResult {
  rows: Record<string, string | number | null | Uint8Array>[];
  changes: number;
}
export interface SqliteOwnerDatabase {
  readonly path: string;
  query(
    sql: string,
    params?: readonly (string | number | null | Uint8Array)[]
  ): Promise<SqliteOwnerResult>;
  transaction(statements: readonly SqliteOwnerStatement[]): Promise<SqliteOwnerResult[]>;
  coordinate<T>(key: string, work: () => Promise<T>): Promise<T>;
  migrate(
    domain: string,
    version: number,
    statements: readonly SqliteOwnerStatement[]
  ): Promise<void>;
}

export interface SqliteAccountStoreOptions {
  sessionTtlMs: number;
  rememberMeTtlMs: number;
  now?: () => Date;
  /**
   * Token hashing/minting capability. Omitted on Node: the package barrel
   * installs `nodeIdentityCrypto` as the process default, which is then used —
   * byte-for-byte the old node:crypto behavior. Non-Node hosts must pass
   * (or register) an explicit capability; nothing here falls back to Node.
   */
  crypto?: IdentityCryptoPort;
}

export function isUniqueViolation(error: unknown, table: string): boolean {
  return (
    error instanceof Error &&
    error.message.includes('UNIQUE constraint failed') &&
    error.message.includes(table)
  );
}

/**
 * SQLite adapter of the account use-case port (T04): the local authority for
 * the default actor. First localDefault bootstraps account + credential
 * ('unusable:local-default') + personal tenant + owner user + tenant_admin
 * binding + singleton marker + audit + live session as ONE transaction batch
 * on the owner; every later call mints a session for that same account. The
 * singleton UNIQUE constraint makes a second default structurally impossible,
 * in-process calls serialize on the owner's coordination key, cross-process
 * writers serialize on the owner's BEGIN IMMEDIATE.
 */
export class SqliteAccountIdentityStore implements AccountIdentityStorePort {
  private deviceSessionStatement(token: string): SqliteOwnerStatement {
    return {
      sql: `SELECT s.account_id,s.device_id FROM identity_account_sessions s
      JOIN identity_accounts a ON a.id=s.account_id AND a.status='active'
      JOIN identity_account_credentials c ON c.account_id=a.id AND c.version=s.credential_version
      JOIN identity_login_devices d ON d.id=s.device_id AND d.account_id=a.id AND d.blocked_at IS NULL
      WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>?`,
      params: [this.crypto.sha256Hex(token), this.now().toISOString()],
      expectRows: 1
    };
  }

  async listLoginDevices(token: string): Promise<{ data: LoginDeviceView[] }> {
    const proof = this.deviceSessionStatement(token);
    const source = (await this.db.query(proof.sql, proof.params)).rows[0];
    if (!source) throw new LoginDeviceError('DEVICE_AUTH_REQUIRED', 401);
    const rows = await this.db.query(
      `SELECT d.*, EXISTS(SELECT 1 FROM identity_device_connections c WHERE c.device_id=d.id AND c.expires_at>?) AS online FROM identity_login_devices d WHERE d.account_id=? AND d.key_hash IS NOT NULL ORDER BY d.is_primary DESC,d.last_seen_at DESC,d.id`,
      [this.now().toISOString(), String(source.account_id)]
    );
    return {
      data: rows.rows.map((d) => ({
        id: String(d.id),
        ...describeLoginDevice(d.user_agent === null ? null : String(d.user_agent)),
        firstIp: d.first_ip === null ? null : String(d.first_ip),
        lastIp: d.last_ip === null ? null : String(d.last_ip),
        firstLoginAt: String(d.first_login_at),
        lastLoginAt: String(d.last_login_at),
        lastSeenAt: String(d.last_seen_at),
        primary: Boolean(d.is_primary),
        blocked: d.blocked_at !== null,
        current: d.id === source.device_id,
        online: !d.blocked_at && Boolean(d.online)
      }))
    };
  }

  async changeLoginDevice(
    token: string,
    id: string,
    action: 'primary' | 'block' | 'allow'
  ): Promise<void> {
    await this.db.coordinate('identity-login-devices', async () => {
      const proof = this.deviceSessionStatement(token);
      const source = (await this.db.query(proof.sql, proof.params)).rows[0];
      if (!source) throw new LoginDeviceError('DEVICE_AUTH_REQUIRED', 401);
      const accountId = String(source.account_id);
      const target = (
        await this.db.query(
          'SELECT is_primary,blocked_at FROM identity_login_devices WHERE id=? AND account_id=?',
          [id, accountId]
        )
      ).rows[0];
      if (!target) throw new LoginDeviceError('DEVICE_NOT_FOUND', 404);
      if (action === 'block' && target.is_primary)
        throw new LoginDeviceError('PRIMARY_DEVICE_REQUIRED', 409);
      if (action === 'primary' && target.blocked_at) throw new LoginDeviceError('DEVICE_BLOCKED');
      const now = this.now().toISOString();
      const writes: SqliteOwnerStatement[] = [proof];
      if (action === 'primary')
        writes.push(
          {
            sql: 'SELECT id FROM identity_login_devices WHERE id=? AND account_id=? AND blocked_at IS NULL',
            params: [id, accountId],
            expectRows: 1
          },
          {
            sql: 'UPDATE identity_login_devices SET is_primary=0 WHERE account_id=?',
            params: [accountId]
          },
          {
            sql: 'UPDATE identity_login_devices SET is_primary=1 WHERE id=? AND account_id=?',
            params: [id, accountId]
          }
        );
      else if (action === 'block')
        writes.push(
          {
            sql: 'SELECT id FROM identity_login_devices WHERE id=? AND account_id=? AND is_primary=0',
            params: [id, accountId],
            expectRows: 1
          },
          {
            sql: 'UPDATE identity_login_devices SET blocked_at=COALESCE(blocked_at,?) WHERE id=? AND account_id=?',
            params: [now, id, accountId]
          },
          {
            sql: 'UPDATE identity_account_sessions SET revoked_at=? WHERE device_id=? AND revoked_at IS NULL',
            params: [now, id]
          },
          { sql: 'DELETE FROM identity_device_connections WHERE device_id=?', params: [id] }
        );
      else
        writes.push({
          sql: 'UPDATE identity_login_devices SET blocked_at=NULL WHERE id=? AND account_id=?',
          params: [id, accountId]
        });
      writes.push({
        sql: "INSERT INTO identity_audit_log(tenant_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES('','account',?,?,'login_device',?,'{}',?)",
        params: [accountId, `account.device.${action}`, id, now]
      });
      await this.db.transaction(writes);
    });
  }
  private readonly now: () => Date;
  private readonly crypto: IdentityCryptoPort;

  private constructor(
    private readonly db: SqliteOwnerDatabase,
    private readonly options: SqliteAccountStoreOptions
  ) {
    this.now = options.now ?? (() => new Date());
    // Explicit capability wins; otherwise the process default the Node barrel
    // installs. Fail at open() time, not mid-transaction.
    if (options.crypto === undefined) {
      this.crypto = requireDefaultIdentityCrypto();
    } else {
      assertIdentityCryptoShape(options.crypto);
      this.crypto = options.crypto;
    }
  }

  /** Applies the identity domain migrations (v1+v2), then returns the store. */
  static async open(
    db: SqliteOwnerDatabase,
    options: SqliteAccountStoreOptions
  ): Promise<SqliteAccountIdentityStore> {
    await applyIdentitySqliteMigrations(db);
    return new SqliteAccountIdentityStore(db, options);
  }

  async localDefault(
    metadata: AccountUseCaseMetadata,
    attempt = 0
  ): Promise<{ login: AccountLogin; tenantId: string }> {
    // Historical SQLite reader/bootstrap exists only for pre-owner migration.
    // Once a host has an owner, old clients must never mint another account session.
    if ((await this.db.query('SELECT 1 FROM host_owners WHERE singleton=1')).rows.length)
      throw new Error('local_account_bootstrap_retired');
    // The singleton-winner retry runs OUTSIDE the coordination scope: a
    // non-reentrant in-process mutex must never be re-acquired while still
    // held (static finding 2026-10-22 — the old recursive call deadlocked the
    // bounded cross-process winner retry). `coordinate` has fully released by
    // the time the catch below runs, so the retry re-enters cleanly, still
    // bounded to one re-drive, and the singleton UNIQUE constraint remains
    // the structural authority — there is exactly one default either way.
    try {
      return await this.db.coordinate('identity-local-default', async () => {
        const saved = (
          await this.db.query('SELECT account_id FROM identity_local_defaults WHERE singleton=1')
        ).rows[0];
        if (saved) return this.loginExisting(String(saved['account_id']), metadata);
        return this.bootstrap(metadata);
      });
    } catch (error) {
      // A concurrent writer (another process) won the singleton insert; its
      // account becomes the one and only default. One bounded retry.
      if (attempt === 0 && isUniqueViolation(error, 'identity_local_defaults')) {
        return this.localDefault(metadata, 1);
      }
      throw error;
    }
  }

  private async bootstrap(
    metadata: AccountUseCaseMetadata
  ): Promise<{ login: AccountLogin; tenantId: string }> {
    const now = this.now().toISOString();
    const accountId = newEntityId();
    const tenantId = newEntityId();
    const userId = newEntityId();
    const email = `default.${accountId}@accounts.invalid`;
    const { token, tokenHash, sessionId, expiresAt, deviceId } = this.prepareSession(metadata);
    const deviceKeyHash = metadata.deviceKey ? this.crypto.sha256Hex(metadata.deviceKey) : null;
    const bootstrapStatements: SqliteOwnerStatement[] = [
      {
        sql: "INSERT INTO identity_accounts(id,authentication_mode,status,created_at) VALUES (?,'account','active',?)",
        params: [accountId, now]
      },
      {
        sql: 'INSERT INTO identity_account_credentials(account_id,email,display_name,password_hash,version,created_at,updated_at) VALUES (?,?,?,?,1,?,?)',
        params: [accountId, email, 'default', 'unusable:local-default', now, now]
      },
      {
        sql: "INSERT INTO identity_tenants(id,name,kind,status,created_at) VALUES (?,?,'personal','active',?)",
        params: [tenantId, 'default', now]
      },
      {
        sql: "INSERT INTO identity_users(id,tenant_id,email,display_name,status,password_hash,password_change_required,created_at,updated_at) VALUES (?,?,?,?,'active','unusable:account',0,?,?)",
        params: [userId, tenantId, email, 'default', now, now]
      },
      {
        sql: "INSERT INTO identity_account_memberships(id,user_id,account_id,tenant_id,status,created_at) VALUES (?,?,?,?,'linked',?)",
        params: [newEntityId(), userId, accountId, tenantId, now]
      },
      {
        sql: 'UPDATE identity_accounts SET owner_user_id=? WHERE id=?',
        params: [userId, accountId],
        expectRows: 1
      },
      {
        sql: "INSERT INTO identity_user_roles(user_id,role_id) VALUES (?,(SELECT id FROM identity_roles WHERE code='tenant_admin' AND deleted=0))",
        params: [userId],
        expectRows: 1
      },
      // Projection derived from the binding rows, never from the input —
      // the same rule as PG's createPersonalAccount.
      {
        sql: "UPDATE identity_users SET roles=COALESCE((SELECT json_group_array(code) FROM (SELECT r.code FROM identity_user_roles ur JOIN identity_roles r ON r.id=ur.role_id WHERE ur.user_id=? ORDER BY r.code)),'[]') WHERE id=?",
        params: [userId, userId]
      },
      {
        sql: 'INSERT INTO identity_login_devices(id,account_id,key_hash,user_agent,first_ip,last_ip,first_login_at,last_login_at,last_seen_at,is_primary) VALUES (?,?,?,?,?,?,?,?,?,1)',
        params: [
          deviceId,
          accountId,
          deviceKeyHash,
          metadata.userAgent?.slice(0, 1024) ?? null,
          metadata.ip,
          metadata.ip,
          now,
          now,
          now
        ]
      },
      {
        sql: "INSERT INTO identity_account_sessions(id,account_id,credential_version,token_hash,remember_me,expires_at,ip,user_agent,device_id,authenticated_by,created_at) VALUES (?,?,1,?,0,?,?,?,?,'local-default',?)",
        params: [
          sessionId,
          accountId,
          tokenHash,
          expiresAt,
          metadata.ip,
          metadata.userAgent,
          deviceId,
          now
        ]
      },
      {
        sql: 'INSERT INTO identity_local_defaults(singleton,account_id,created_at) VALUES (1,?,?)',
        params: [accountId, now]
      },
      {
        sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',?,'account.register','account',?,'{}',?)",
        params: [accountId, accountId, now]
      },
      {
        sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES (?,NULL,'account',?,'account.personal_space.create','account',?,?,?)",
        params: [tenantId, accountId, accountId, JSON.stringify({ contextId: userId }), now]
      }
    ];
    // A keyed bootstrap device starts at credential generation 1; keyless
    // placeholder devices are never credentialed (they cannot be paired).
    if (deviceKeyHash) {
      bootstrapStatements.push({
        sql: "INSERT INTO identity_device_credential_generations(id,device_id,generation,key_hash,issued_at,expires_at,issued_via,retired_at) VALUES (?,?,1,?,?,NULL,'local-default',NULL)",
        params: [newEntityId(), deviceId, deviceKeyHash, now]
      });
    }
    await this.db.transaction(bootstrapStatements);
    return {
      login: this.loginView(
        token,
        accountId,
        sessionId,
        email,
        'default',
        now,
        expiresAt,
        metadata
      ),
      tenantId
    };
  }

  private async loginExisting(
    accountId: string,
    metadata: AccountUseCaseMetadata
  ): Promise<{ login: AccountLogin; tenantId: string }> {
    const now = this.now().toISOString();
    const row = (
      await this.db.query(
        `SELECT c.email,c.display_name,u.tenant_id FROM identity_accounts a
         JOIN identity_account_credentials c ON c.account_id=a.id
         JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
         JOIN identity_tenants t ON t.id=u.tenant_id AND t.status='active'
         WHERE a.id=? AND a.status='active' AND a.authentication_mode='account'
         AND c.password_hash='unusable:local-default'`,
        [accountId]
      )
    ).rows[0];
    if (!row) throw new AccountIdentityError('account_unavailable');
    if (metadata.deviceKey) {
      const blocked = (
        await this.db.query(
          'SELECT 1 AS blocked FROM identity_login_devices WHERE account_id=? AND key_hash=? AND blocked_at IS NOT NULL',
          [accountId, this.crypto.sha256Hex(metadata.deviceKey)]
        )
      ).rows[0];
      if (blocked) throw new LoginDeviceError('DEVICE_BLOCKED');
    }
    const { token, tokenHash, sessionId, expiresAt, deviceId } = this.prepareSession(metadata);
    await this.db.transaction([
      ...this.bindDeviceStatements(accountId, metadata, deviceId, now),
      {
        sql: `INSERT INTO identity_account_sessions(id,account_id,credential_version,token_hash,remember_me,expires_at,ip,user_agent,device_id,authenticated_by,created_at) VALUES (?,?,(SELECT version FROM identity_account_credentials WHERE account_id=?),?,0,?,?,?,${metadata.deviceKey ? '(SELECT id FROM identity_login_devices WHERE account_id=? AND key_hash=?)' : '?'},'local-default',?)`,
        params: [
          sessionId,
          accountId,
          accountId,
          tokenHash,
          expiresAt,
          metadata.ip,
          metadata.userAgent,
          ...(metadata.deviceKey
            ? [accountId, this.crypto.sha256Hex(metadata.deviceKey)]
            : [deviceId]),
          now
        ]
      }
    ]);
    return {
      login: this.loginView(
        token,
        accountId,
        sessionId,
        String(row['email']),
        String(row['display_name']),
        now,
        expiresAt,
        metadata
      ),
      tenantId: String(row['tenant_id'])
    };
  }

  /** Shared session material; the device row identity is decided by the caller's bind step. */
  private prepareSession(_metadata: AccountUseCaseMetadata) {
    const token = `acs_${this.crypto.randomUrlSafeToken()}`;
    return {
      token,
      tokenHash: this.crypto.sha256Hex(token),
      sessionId: newEntityId(),
      expiresAt: new Date(this.now().getTime() + this.options.sessionTtlMs).toISOString(),
      deviceId: newEntityId()
    };
  }

  /**
   * bindLoginDevice translated to conditional batches: a blocked key refuses
   * inside the same transaction (guarded SELECT expecting zero blocked rows),
   * a known key refreshes its login facts and takes over primary from
   * placeholder rows, an unknown key inserts (0-or-1 changes: the writer
   * serialization makes losing impossible, and 0 simply means the row exists).
   */
  private bindDeviceStatements(
    accountId: string,
    metadata: AccountUseCaseMetadata,
    freshDeviceId: string,
    now: string
  ): SqliteOwnerStatement[] {
    const keyHash = metadata.deviceKey ? this.crypto.sha256Hex(metadata.deviceKey) : null;
    const userAgent = metadata.userAgent?.slice(0, 1024) ?? null;
    if (!keyHash) {
      // Historical placeholder device, exactly like the PG path creates for
      // keyless clients: never paired, never blocking.
      return [
        {
          sql: 'INSERT INTO identity_login_devices(id,account_id,key_hash,user_agent,first_ip,last_ip,first_login_at,last_login_at,last_seen_at,is_primary) VALUES (?,?,NULL,?,?,?,?,?,?,NOT EXISTS(SELECT 1 FROM identity_login_devices WHERE account_id=?))',
          params: [
            freshDeviceId,
            accountId,
            userAgent,
            metadata.ip,
            metadata.ip,
            now,
            now,
            now,
            accountId
          ]
        }
      ];
    }
    return [
      // CAS guard: exactly zero blocked rows for this key, else the batch aborts.
      {
        sql: 'SELECT 1 AS blocked FROM identity_login_devices WHERE account_id=? AND key_hash=? AND blocked_at IS NOT NULL',
        params: [accountId, keyHash],
        expectRows: 0
      },
      // Unknown key: insert; primary only when the account has no devices yet.
      {
        sql: 'INSERT INTO identity_login_devices(id,account_id,key_hash,user_agent,first_ip,last_ip,first_login_at,last_login_at,last_seen_at,is_primary) SELECT ?,?,?,?,?,?,?,?,?,NOT EXISTS(SELECT 1 FROM identity_login_devices WHERE account_id=?) WHERE NOT EXISTS(SELECT 1 FROM identity_login_devices WHERE account_id=? AND key_hash=?)',
        params: [
          freshDeviceId,
          accountId,
          keyHash,
          userAgent,
          metadata.ip,
          metadata.ip,
          now,
          now,
          now,
          accountId,
          accountId,
          keyHash
        ]
      },
      // Known or freshly inserted key: refresh facts and hold primary (the PG
      // recognizePrimary behavior for keyed devices).
      {
        sql: 'UPDATE identity_login_devices SET last_ip=?,user_agent=?,last_login_at=?,last_seen_at=?,is_primary=1 WHERE account_id=? AND key_hash=? AND blocked_at IS NULL',
        params: [metadata.ip, userAgent, now, now, accountId, keyHash]
      },
      // Credential authority: whichever device row holds this key gets its
      // generation-1 row, exactly once (a re-login never mints a second one).
      {
        sql: "INSERT INTO identity_device_credential_generations(id,device_id,generation,key_hash,issued_at,expires_at,issued_via,retired_at) SELECT ?,d.id,1,d.key_hash,?,NULL,'login',NULL FROM identity_login_devices d WHERE d.account_id=? AND d.key_hash=? AND d.blocked_at IS NULL AND NOT EXISTS(SELECT 1 FROM identity_device_credential_generations g WHERE g.key_hash=d.key_hash)",
        params: [newEntityId(), now, accountId, keyHash]
      },
      // A real key outranks the automatically-chosen historical placeholder.
      {
        sql: 'UPDATE identity_login_devices SET is_primary=0 WHERE account_id=? AND is_primary=1 AND key_hash IS NULL AND EXISTS(SELECT 1 FROM identity_login_devices WHERE account_id=? AND key_hash=? AND is_primary=1)',
        params: [accountId, accountId, keyHash]
      }
    ];
  }

  private loginView(
    token: string,
    accountId: string,
    sessionId: string,
    email: string,
    displayName: string,
    createdAt: string,
    expiresAt: string,
    metadata: AccountUseCaseMetadata
  ): AccountLogin {
    return {
      token,
      principal: {
        authentication: { kind: 'account-session', accountId, sessionId },
        email,
        displayName,
        session: {
          id: sessionId,
          createdAt,
          expiresAt,
          rememberMe: false,
          ip: metadata.ip,
          userAgent: metadata.userAgent
        }
      }
    };
  }

  /**
   * The account's owner-user row, derived ONLY from the persisted binding
   * (`identity_accounts.owner_user_id` → `identity_users`), never from the
   * input: the same rule as the role projection at bootstrap. A missing or
   * dangling binding answers null — no fabricated user, no fallback rows.
   * Read-only; the schema and the bootstrap writer stay the one authority.
   */
  async ownerUser(accountId: string): Promise<AccountOwnerUserView | null> {
    const row = (
      await this.db.query(
        `SELECT a.id AS account_id,u.id AS user_id,u.tenant_id,u.email,u.display_name,u.status,u.roles
         FROM identity_accounts a
         JOIN identity_users u ON u.id=a.owner_user_id
         WHERE a.id=? AND a.status='active' AND a.authentication_mode='account'`,
        [accountId]
      )
    ).rows[0];
    if (!row) return null;
    let roles: string[] = [];
    const rawRoles = row['roles'];
    if (typeof rawRoles === 'string' && rawRoles.length > 0) {
      try {
        const parsed: unknown = JSON.parse(rawRoles);
        if (Array.isArray(parsed)) {
          roles = parsed.filter((role): role is string => typeof role === 'string');
        }
      } catch {
        roles = []; // a corrupt projection reads as no roles, never as a guess
      }
    }
    return {
      accountId: String(row['account_id']),
      userId: String(row['user_id']),
      tenantId: String(row['tenant_id']),
      email: String(row['email']),
      displayName: String(row['display_name']),
      status: String(row['status']),
      roles
    };
  }

  async resolve(token: string): Promise<AccountPrincipal | null> {
    if (!token.startsWith('acs_')) return null;
    const row = (
      await this.db.query(
        `SELECT c.account_id,c.email,c.display_name,s.id AS session_id,s.created_at,s.expires_at,s.remember_me,s.ip,s.user_agent
         FROM identity_account_sessions s
         JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version
         JOIN identity_accounts a ON a.id=c.account_id AND a.status='active' AND a.authentication_mode='account'
         WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>?
         AND NOT EXISTS (SELECT 1 FROM host_owner_legacy_accounts h WHERE h.account_id=a.id)
         AND NOT EXISTS (SELECT 1 FROM identity_login_devices d WHERE d.id=s.device_id AND d.blocked_at IS NOT NULL)`,
        [this.crypto.sha256Hex(token), this.now().toISOString()]
      )
    ).rows[0];
    if (!row) return null;
    return {
      authentication: {
        kind: 'account-session',
        accountId: String(row['account_id']),
        sessionId: String(row['session_id'])
      },
      email: String(row['email']),
      displayName: String(row['display_name']),
      session: {
        id: String(row['session_id']),
        createdAt: String(row['created_at']),
        expiresAt: String(row['expires_at']),
        rememberMe: Number(row['remember_me']) === 1,
        ip: (row['ip'] as string | null) ?? null,
        userAgent: (row['user_agent'] as string | null) ?? null
      }
    };
  }

  /** Only ordinary expiry of this host's current local account can be recovered.
   * Revocation, changed credentials, blocked devices and foreign accounts still refuse. */
  async canResumeLocalDefault(token: string): Promise<boolean> {
    if (!token.startsWith('acs_')) return false;
    const result = await this.db.query(
      `SELECT 1 FROM identity_account_sessions s
       JOIN identity_local_defaults l ON l.account_id=s.account_id AND l.singleton=1
       JOIN identity_accounts a ON a.id=s.account_id AND a.status='active' AND a.authentication_mode='account'
       JOIN identity_account_credentials c ON c.account_id=a.id AND c.version=s.credential_version
         AND c.password_hash='unusable:local-default'
       JOIN identity_login_devices d ON d.id=s.device_id AND d.account_id=a.id AND d.blocked_at IS NULL
       WHERE s.token_hash=? AND s.authenticated_by='local-default'
         AND s.revoked_at IS NULL AND s.expires_at<=? LIMIT 1`,
      [this.crypto.sha256Hex(token), this.now().toISOString()]
    );
    return result.rows.length === 1 || this.canResumeClaimedDefault(token);
  }

  /** The explicit claim may revoke the browser cookie before it receives a reply. */
  async canResumeClaimedDefault(token: string): Promise<boolean> {
    if (!token.startsWith('acs_')) return false;
    const result = await this.db.query(
      `WITH RECURSIVE claimed(id,owner_id,depth) AS (
        SELECT a.id,a.owner_user_id,0 FROM identity_account_sessions s
        JOIN identity_accounts a ON a.id=s.account_id AND a.status='merged'
        WHERE s.token_hash=? AND s.revoked_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM identity_login_devices d WHERE d.id=s.device_id AND d.blocked_at IS NOT NULL)
        UNION ALL SELECT h.new_account_id,c.owner_id,c.depth+1
        FROM identity_account_id_history h JOIN claimed c ON h.old_account_id=c.id WHERE c.depth<16
      ) SELECT 1 FROM claimed c JOIN identity_local_defaults d ON d.account_id=c.id AND d.singleton=1
        JOIN identity_accounts a ON a.id=c.id AND a.status='active' AND a.owner_user_id=c.owner_id
        WHERE c.depth>0 LIMIT 1`,
      [this.crypto.sha256Hex(token)]
    );
    return result.rows.length === 1;
  }

  async logout(token: string): Promise<void> {
    if (!token.startsWith('acs_')) return;
    await this.db.transaction([
      {
        sql: 'UPDATE identity_account_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL',
        params: [this.now().toISOString(), this.crypto.sha256Hex(token)]
      }
    ]);
  }
}
