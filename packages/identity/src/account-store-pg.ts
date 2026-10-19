import type { Pool, PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import { newSessionToken } from './password.js';
import { hashSessionToken } from './store.js';
import { bindLoginDevice } from './login-devices.js';
import { PgIdentityStore } from './pg.js';
import {
  AccountIdentityError,
  type AccountIdentityOptions,
  type AccountLogin,
  type AccountPrincipal
} from './account-identity.js';
import type { AccountIdentityStorePort, AccountUseCaseMetadata } from './account-store.js';

interface CredentialRow {
  account_id: string;
  email: string;
  display_name: string;
  password_hash: string;
  version: string;
}

/**
 * PG adapter of the account use-case port (T04). The SQL below is moved
 * VERBATIM out of AccountIdentityService (localDefault / createAccount /
 * mint / resolve / logout, including the advisory-lock serialization and the
 * FOR UPDATE revalidation) — managed deployments keep byte-identical
 * behavior; the service now delegates its three port methods here.
 */
export class PgAccountIdentityStore implements AccountIdentityStorePort {
  constructor(
    private readonly pool: Pool,
    private readonly options: AccountIdentityOptions
  ) {}

  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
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

  localDefault(
    metadata: AccountUseCaseMetadata
  ): Promise<{ login: AccountLogin; tenantId: string }> {
    return this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('identity-local-default'))");
      const saved = (
        await client.query<{ account_id: string }>(
          'SELECT account_id FROM identity_local_defaults WHERE singleton=true'
        )
      ).rows[0];
      if (!saved) {
        const id = newEntityId();
        const result = await this.createAccount(
          client,
          id,
          `default.${id}@accounts.invalid`,
          'default',
          'unusable:local-default',
          metadata
        );
        await client.query('INSERT INTO identity_local_defaults(account_id) VALUES ($1)', [id]);
        return result;
      }
      const credential = (
        await client.query<CredentialRow & { tenant_id: string }>(
          `SELECT c.*,c.version::text,u.tenant_id FROM identity_accounts a
         JOIN identity_account_credentials c ON c.account_id=a.id
         JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
         JOIN identity_tenants t ON t.id=u.tenant_id AND t.status='active'
         WHERE a.id=$1 AND a.status='active' AND a.authentication_mode='account'
         AND c.password_hash='unusable:local-default' FOR UPDATE OF a,c`,
          [saved.account_id]
        )
      ).rows[0];
      if (!credential) throw new AccountIdentityError('account_unavailable');
      return {
        login: await this.mint(client, credential, {
          ...metadata,
          authenticatedBy: 'local-default'
        }),
        tenantId: credential.tenant_id
      };
    });
  }

  /** A single transaction creates the account, credentials, storage owner and
   * session. A member insert is never relied upon to mint the account ID. */
  async createAccount(
    client: PoolClient,
    id: string,
    email: string,
    name: string,
    hash: string,
    metadata: AccountUseCaseMetadata
  ): Promise<{ login: AccountLogin; tenantId: string }> {
    await client.query(
      "INSERT INTO identity_accounts(id,authentication_mode) VALUES ($1,'account')",
      [id]
    );
    const credential = (
      await client.query<CredentialRow>(
        `INSERT INTO identity_account_credentials(account_id,email,display_name,password_hash)
       VALUES ($1,$2,$3,$4) RETURNING *,version::text`,
        [id, email, name, hash]
      )
    ).rows[0]!;
    const login = await this.mint(client, credential, {
      ...metadata,
      authenticatedBy: hash === 'unusable:local-default' ? 'local-default' : 'password'
    });
    const owner = await new PgIdentityStore(this.pool).createPersonalAccount(
      {
        tenantId: newEntityId(),
        tenantName: name,
        userId: newEntityId(),
        email,
        displayName: name,
        passwordHash: 'unusable:account',
        accountAuthentication: login.principal.authentication
      },
      client
    );
    await client.query(
      `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
      VALUES ('',NULL,'account',$1,'account.register','account',$1,'{}',now())`,
      [id]
    );
    return { login, tenantId: owner.tenantId };
  }

  async mint(
    client: PoolClient,
    credential: CredentialRow,
    metadata: {
      ip: string | null;
      userAgent: string | null;
      rememberMe?: boolean | undefined;
      deviceKey?: string | undefined;
      authenticatedBy?: 'password' | 'feishu' | 'local-default';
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
      `INSERT INTO identity_account_sessions(id,account_id,credential_version,token_hash,remember_me,expires_at,ip,user_agent,device_id,authenticated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING created_at`,
      [
        id,
        credential.account_id,
        credential.version,
        hashSessionToken(token),
        rememberMe,
        expiresAt,
        metadata.ip,
        metadata.userAgent,
        deviceId,
        metadata.authenticatedBy ?? 'password'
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

  async resolve(token: string): Promise<AccountPrincipal | null> {
    if (!token.startsWith('acs_')) return null;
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
  }

  async logout(token: string): Promise<void> {
    await this.pool.query(
      'UPDATE identity_account_sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL',
      [hashSessionToken(token)]
    );
  }
}
