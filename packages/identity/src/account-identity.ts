import { bindLoginDevice } from './login-devices.js';
import { randomUUID } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { Pool, PoolClient } from 'pg';
import {
  hashPassword,
  newSessionToken,
  passwordPolicyError,
  verifyPasswordDetailed
} from './password.js';
import { hashSessionToken, normalizeEmail } from './store.js';
import { LoginThrottle } from './throttle.js';
import { readAuthenticatedAccount, type AccountAuthentication } from './account-authentication.js';
import { PgIdentityStore } from './pg.js';
import {
  closeAccountInTransaction,
  previewAccountClosure,
  readAccountClosure,
  type AccountClosurePreview,
  type AccountClosureReceipt
} from './account-closure.js';

export class AccountIdentityError extends Error {
  readonly statusCode: number;
  constructor(
    readonly code:
      | 'account_unavailable'
      | 'invalid_credentials'
      | 'login_locked'
      | 'email_already_registered'
      | 'invalid_password'
  ) {
    super(code);
    this.name = 'AccountIdentityError';
    this.statusCode =
      code === 'login_locked'
        ? 429
        : code === 'email_already_registered'
          ? 409
          : code === 'invalid_password'
            ? 400
            : 401;
  }
}
export interface AccountPrincipal {
  authentication: AccountAuthentication;
  email: string;
  displayName: string;
  session: {
    id: string;
    createdAt: string;
    expiresAt: string;
    rememberMe: boolean;
    ip: string | null;
    userAgent: string | null;
  };
}
export interface AccountLogin {
  token: string;
  principal: AccountPrincipal;
}
export interface AccountIdentityOptions {
  sessionTtlMs: number;
  rememberMeTtlMs: number;
  throttle: LoginThrottle;
  legacyPasswordPepper?: string | undefined;
}
interface CredentialRow {
  account_id: string;
  email: string;
  display_name: string;
  password_hash: string;
  version: string;
}
export class AccountIdentityService {
  private closed = false;
  private readonly pending = new Set<Promise<unknown>>();
  constructor(
    private readonly pool: Pool,
    private readonly options: AccountIdentityOptions
  ) {}
  close(): void {
    this.closed = true;
  }
  async drain(): Promise<void> {
    await Promise.allSettled([...this.pending]);
  }
  private run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new AccountIdentityError('account_unavailable'));
    const result = operation();
    this.pending.add(result);
    void result.finally(() => this.pending.delete(result)).catch(() => undefined);
    return result;
  }
  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  /** Proves an existing personal password before retiring its legacy login.
   * Organization identities are deliberately never promoted by this path. */
  activatePersonal(
    userId: string,
    password: string,
    metadata: {
      ip: string | null;
      userAgent: string | null;
      rememberMe?: boolean | undefined;
      deviceKey?: string | undefined;
    }
  ): Promise<AccountLogin | null> {
    return this.run(async () => {
      const found = await this.pool.query<CredentialRow>(
        `SELECT m.account_id,u.email,u.display_name,u.password_hash,'1'::text AS version
         FROM identity_users u JOIN identity_tenants t ON t.id=u.tenant_id AND t.kind='personal' AND t.status='active'
         JOIN identity_account_memberships m ON m.user_id=u.id AND m.status='linked'
         JOIN identity_accounts a ON a.id=m.account_id AND a.status='active' AND a.authentication_mode='legacy'
         WHERE u.id=$1 AND u.status='active'`,
        [userId]
      );
      const source = found.rows[0];
      if (!source) {
        const existing = await this.pool.query<{ email: string; account_id: string }>(
          "SELECT u.email,m.account_id FROM identity_users u JOIN identity_tenants t ON t.id=u.tenant_id AND t.kind='personal' JOIN identity_account_memberships m ON m.user_id=u.id WHERE u.id=$1",
          [userId]
        );
        if (!existing.rows[0]) return null;
        const login = await this.login({
          email: existing.rows[0].email,
          expectedAccountId: existing.rows[0].account_id,
          password,
          ...metadata
        });
        if (!login) throw new AccountIdentityError('account_unavailable');
        return login;
      }
      if (
        !(await verifyPasswordDetailed(
          password,
          source.password_hash,
          this.options.legacyPasswordPepper
        ))
      )
        throw new AccountIdentityError('invalid_credentials');
      const hash = await hashPassword(password);
      return this.transaction(async (client) => {
        const account = await client.query(
          "SELECT 1 FROM identity_accounts WHERE id=$1 AND status='active' AND authentication_mode='legacy' FOR UPDATE",
          [source.account_id]
        );
        if (!account.rowCount) throw new AccountIdentityError('account_unavailable');
        // Use the same ordering as space deletion: account, tenant, user.
        const tenant = await client.query(
          `SELECT t.id FROM identity_tenants t JOIN identity_users u ON u.tenant_id=t.id WHERE u.id=$1 AND t.kind='personal' AND t.status='active' FOR SHARE OF t`,
          [userId]
        );
        if (!tenant.rowCount) throw new AccountIdentityError('account_unavailable');
        const proof = await client.query(
          `SELECT 1 FROM identity_users u JOIN identity_account_memberships m ON m.user_id=u.id WHERE u.id=$1 AND u.password_hash=$2 AND u.email=$3 AND u.status='active' AND m.account_id=$4 AND m.status='linked' FOR UPDATE OF u,m`,
          [userId, source.password_hash, source.email, source.account_id]
        );
        if (!proof.rowCount) throw new AccountIdentityError('account_unavailable');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `personal-register:${source.email}`
        ]);
        const duplicate = await client.query(
          'SELECT 1 FROM identity_account_credentials WHERE email=$1',
          [source.email]
        );
        if (duplicate.rowCount) throw new AccountIdentityError('email_already_registered');
        await client.query(
          'INSERT INTO identity_account_credentials(account_id,email,display_name,password_hash) VALUES ($1,$2,$3,$4)',
          [source.account_id, source.email, source.display_name, hash]
        );
        await client.query(
          "UPDATE identity_accounts SET authentication_mode='account' WHERE id=$1",
          [source.account_id]
        );
        await client.query(
          'UPDATE identity_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',
          [userId]
        );
        await client.query(
          `INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) VALUES ('',$1,'account.credentials.activate','account',$2,'{}',now())`,
          [userId, source.account_id]
        );
        return this.mint(client, { ...source, password_hash: hash }, metadata);
      });
    });
  }
  /** Null is a non-matching independent credential; caller may check the
   * explicitly separate enterprise credential without granting account scope. */
  login(input: {
    email: string;
    expectedAccountId?: string;
    deviceKey?: string | undefined;
    password: string;
    rememberMe?: boolean | undefined;
    ip: string | null;
    userAgent: string | null;
  }): Promise<AccountLogin | null> {
    return this.run(async () => {
      const key = `${normalizeEmail(input.email)}|${input.ip ?? 'unknown'}`;
      if (this.options.throttle.status(key).locked) throw new AccountIdentityError('login_locked');
      const found = await this.pool.query<CredentialRow>(
        'SELECT *,version::text FROM identity_account_credentials WHERE email=$1',
        [normalizeEmail(input.email)]
      );
      const credential = found.rows[0];
      if (!credential) return null;
      if (
        input.expectedAccountId !== undefined &&
        credential.account_id !== input.expectedAccountId
      )
        return null;
      if (!(await verifyPasswordDetailed(input.password, credential.password_hash))) return null;
      return this.transaction(async (client) => {
        await client.query('SELECT id FROM identity_accounts WHERE id=$1 FOR UPDATE', [
          credential.account_id
        ]);
        const valid = await client.query(
          `SELECT 1 FROM identity_accounts a JOIN identity_account_credentials c ON c.account_id=a.id WHERE a.id=$1 AND a.status='active' AND a.authentication_mode='account' AND c.version=$2 FOR UPDATE OF c`,
          [credential.account_id, credential.version]
        );
        if (!valid.rowCount) throw new AccountIdentityError('account_unavailable');
        this.options.throttle.reset(key);
        return this.mint(client, credential, input);
      });
    });
  }
  recordLoginFailure(email: string, ip: string | null): void {
    this.options.throttle.recordFailure(`${normalizeEmail(email)}|${ip ?? 'unknown'}`);
  }
  private async mint(
    client: PoolClient,
    credential: CredentialRow,
    metadata: {
      ip: string | null;
      userAgent: string | null;
      rememberMe?: boolean | undefined;
      deviceKey?: string | undefined;
    }
  ): Promise<AccountLogin> {
    const deviceId = await bindLoginDevice(client, credential.account_id, metadata);
    const token = `acs_${newSessionToken()}`;
    const id = newEntityId();
    const rememberMe = metadata.rememberMe === true;
    const expiresAt = new Date(
      Date.now() + (rememberMe ? this.options.rememberMeTtlMs : this.options.sessionTtlMs)
    ).toISOString();
    const row = await client.query<{ created_at: Date }>(
      `INSERT INTO identity_account_sessions(id,account_id,credential_version,token_hash,remember_me,expires_at,ip,user_agent,device_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING created_at`,
      [
        id,
        credential.account_id,
        credential.version,
        hashSessionToken(token),
        rememberMe,
        expiresAt,
        metadata.ip,
        metadata.userAgent,
        deviceId
      ]
    );
    return {
      token,
      principal: {
        authentication: {
          kind: 'account-session',
          accountId: credential.account_id,
          sessionId: id
        },
        email: credential.email,
        displayName: credential.display_name,
        session: {
          id,
          expiresAt,
          createdAt: row.rows[0]!.created_at.toISOString(),
          rememberMe,
          ip: metadata.ip,
          userAgent: metadata.userAgent
        }
      }
    };
  }
  resolve(token: string): Promise<AccountPrincipal | null> {
    if (!token.startsWith('acs_')) return Promise.resolve(null);
    return this.run(async () => {
      const result = await this.pool.query<
        CredentialRow & {
          id: string;
          created_at: Date;
          expires_at: Date;
          remember_me: boolean;
          ip: string | null;
          user_agent: string | null;
        }
      >(
        `SELECT c.account_id,c.email,c.display_name,s.id,s.created_at,s.expires_at,s.remember_me,s.ip,s.user_agent
         FROM identity_account_sessions s JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version
         JOIN identity_accounts a ON a.id=c.account_id AND a.status='active' AND a.authentication_mode='account'
         WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now()
     AND NOT EXISTS (SELECT 1 FROM identity_login_devices d WHERE d.id=s.device_id AND d.blocked_at IS NOT NULL)`,
        [hashSessionToken(token)]
      );
      const row = result.rows[0];
      return row
        ? {
            authentication: {
              kind: 'account-session',
              accountId: row.account_id,
              sessionId: row.id
            },
            email: row.email,
            displayName: row.display_name,
            session: {
              id: row.id,
              createdAt: row.created_at.toISOString(),
              expiresAt: row.expires_at.toISOString(),
              rememberMe: row.remember_me,
              ip: row.ip,
              userAgent: row.user_agent
            }
          }
        : null;
    });
  }
  personalContext(source: AccountAuthentication): Promise<string | null> {
    return this.ownerContext(source);
  }
  /** Stable account subject; joining a company never selects a new identity. */
  ownerContext(source: AccountAuthentication): Promise<string | null> {
    return this.run(async () => {
      if (!(await readAuthenticatedAccount(this.pool, source)))
        throw new AccountIdentityError('account_unavailable');
      const rows = await this.pool.query<{ id: string }>(
        `SELECT u.id FROM identity_accounts a
         JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
         JOIN identity_account_memberships m ON m.account_id=a.id AND m.user_id=u.id AND m.status='linked'
         LEFT JOIN identity_tenants t ON t.id=u.tenant_id
         WHERE a.id=$1 AND (u.tenant_id='' OR t.status='active')`,
        [source.accountId]
      );
      return rows.rows[0]?.id ?? null;
    });
  }

  /** Provision the internal storage subject lazily for older accounts. This
   * is account initialization, never an interactive space choice. */
  async ensureOwnerContext(source: AccountAuthentication): Promise<string> {
    const existing = await this.ownerContext(source);
    if (existing) return existing;
    try {
      return (await this.createPersonalSpace(source)).contextId;
    } catch (error) {
      // Concurrent first requests converge on the account-locked provision.
      const owner = await this.ownerContext(source);
      if (owner) return owner;
      throw error;
    }
  }

  /** Revalidate independent account proof without requiring a current enterprise or personal space. */
  authorizeAccount(source: AccountAuthentication): Promise<string> {
    return this.run(async () => {
      const account = await readAuthenticatedAccount(this.pool, source);
      if (!account) throw new AccountIdentityError('account_unavailable');
      return account.account_id;
    });
  }
  logout(token: string): Promise<void> {
    return this.run(async () => {
      await this.pool.query(
        'UPDATE identity_account_sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL',
        [hashSessionToken(token)]
      );
    });
  }
  createPersonalSpace(
    source: AccountAuthentication
  ): Promise<{ contextId: string; tenantId: string }> {
    return this.run(async () => {
      const account = await readAuthenticatedAccount(this.pool, source);
      if (!account) throw new AccountIdentityError('account_unavailable');
      const user = await new PgIdentityStore(this.pool).createPersonalAccount({
        tenantId: newEntityId(),
        tenantName: account.display_name,
        userId: newEntityId(),
        email: account.email,
        displayName: account.display_name,
        passwordHash: `unusable:account:${randomUUID()}`,
        accountAuthentication: source
      });
      return { contextId: user.id, tenantId: user.tenantId };
    });
  }
  previewClosure(source: AccountAuthentication): Promise<AccountClosurePreview> {
    return this.run(() =>
      this.transaction(async (client) => {
        if (!(await readAuthenticatedAccount(client, source, true)))
          throw new AccountIdentityError('account_unavailable');
        return previewAccountClosure(client, source.accountId);
      })
    );
  }
  closureStatus(id: string): Promise<AccountClosureReceipt | null> {
    return this.run(() => readAccountClosure(this.pool, id));
  }
  closeAccount(
    source: AccountAuthentication,
    currentPassword: string
  ): Promise<{ id: string; deletionIds: string[] }> {
    return this.run(async () => {
      const key = `close:${source.accountId}`;
      if (this.options.throttle.status(key).locked) throw new AccountIdentityError('login_locked');
      if (!(await readAuthenticatedAccount(this.pool, source)))
        throw new AccountIdentityError('account_unavailable');
      const credential = (
        await this.pool.query<CredentialRow>(
          'SELECT *,version::text FROM identity_account_credentials WHERE account_id=$1',
          [source.accountId]
        )
      ).rows[0];
      if (
        !credential ||
        !(await verifyPasswordDetailed(currentPassword, credential.password_hash))
      ) {
        this.options.throttle.recordFailure(key);
        throw new AccountIdentityError('invalid_credentials');
      }
      const receipt = await this.transaction(async (client) => {
        if (!(await readAuthenticatedAccount(client, source, true)))
          throw new AccountIdentityError('account_unavailable');
        const current = await client.query(
          'SELECT 1 FROM identity_account_credentials WHERE account_id=$1 AND version=$2',
          [source.accountId, credential.version]
        );
        if (!current.rowCount) throw new AccountIdentityError('account_unavailable');
        return closeAccountInTransaction(client, source.accountId);
      });
      this.options.throttle.reset(key);
      return receipt;
    });
  }
  changePassword(
    source: AccountAuthentication,
    currentPassword: string,
    password: string
  ): Promise<void> {
    return this.run(async () => {
      if (passwordPolicyError(password)) throw new AccountIdentityError('invalid_password');
      const key = `change:${source.accountId}`;
      if (this.options.throttle.status(key).locked) throw new AccountIdentityError('login_locked');
      const credential = (
        await this.pool.query<CredentialRow>(
          'SELECT *,version::text FROM identity_account_credentials WHERE account_id=$1',
          [source.accountId]
        )
      ).rows[0];
      if (
        !credential ||
        !(await verifyPasswordDetailed(currentPassword, credential.password_hash))
      ) {
        this.options.throttle.recordFailure(key);
        throw new AccountIdentityError('invalid_credentials');
      }
      const hash = await hashPassword(password);
      await this.transaction(async (client) => {
        if (!(await readAuthenticatedAccount(client, source, true)))
          throw new AccountIdentityError('account_unavailable');
        const changed = await client.query(
          'UPDATE identity_account_credentials SET password_hash=$1,version=version+1,updated_at=now() WHERE account_id=$2 AND version=$3 RETURNING version',
          [hash, source.accountId, credential.version]
        );
        if (!changed.rowCount) throw new AccountIdentityError('account_unavailable');
        await client.query(
          'UPDATE identity_account_sessions SET revoked_at=now() WHERE account_id=$1 AND id<>$2 AND revoked_at IS NULL',
          [source.accountId, source.sessionId]
        );
        await client.query(
          'UPDATE identity_account_sessions SET credential_version=$1 WHERE id=$2',
          [changed.rows[0]!.version, source.sessionId]
        );
        await client.query(
          `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',$1,'account.password.change','account',$1,'{}',now())`,
          [source.accountId]
        );
      });
      this.options.throttle.reset(key);
    });
  }
}
