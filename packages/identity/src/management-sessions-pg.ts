import type { Pool } from 'pg';
import { readAuthenticatedAccount, type AccountAuthentication } from './account-authentication.js';
import { readResourceIdentity } from './resource-identity.js';
import type { RoleDirectoryStore } from './role-directory.js';
import {
  ManagementSessionError,
  ManagementSessionService,
  managementTenantKind,
  type ManagementSessionStore,
  type ManagementAuthority,
  type ManagementScope
} from './management-sessions.js';

export class PgManagementSessionStore implements ManagementSessionStore<AccountAuthentication> {
  constructor(private readonly pool: Pool) {}
  async credential(source: AccountAuthentication) {
    if (!(await readAuthenticatedAccount(this.pool, source))) return null;
    const row = (
      await this.pool.query<{ password_hash: string; version: string }>(
        'SELECT password_hash,version::text FROM identity_account_credentials WHERE account_id=$1',
        [source.accountId]
      )
    ).rows[0];
    return row ? { version: row.version, passwordHash: row.password_hash } : null;
  }
  async create(input: Parameters<ManagementSessionStore<AccountAuthentication>['create']>[0]) {
    const { source, scope } = input;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (!(await readAuthenticatedAccount(client, source, true)))
        throw new ManagementSessionError('management_denied');
      const version = await client.query(
        'SELECT 1 FROM identity_account_credentials WHERE account_id=$1 AND version=$2',
        [source.accountId, input.credentialVersion]
      );
      if (!version.rowCount) throw new ManagementSessionError('management_denied');
      await client.query(
        'INSERT INTO identity_management_sessions(id,account_id,source_session_id,user_id,tenant_id,token_hash,expires_at,credential_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [
          input.id,
          source.accountId,
          source.sessionId,
          scope.userId,
          scope.tenantId,
          input.tokenHash,
          input.expiresAt,
          input.credentialVersion
        ]
      );
      await client.query(
        `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES($1,$2,'account',$3,'account.management_session.issue','management_session',$4,'{}',now())`,
        [scope.tenantId, scope.userId, source.accountId, input.id]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async find(
    selector: { tokenHash: string } | { reference: string },
    source: AccountAuthentication
  ) {
    if (!(await readAuthenticatedAccount(this.pool, source))) return null;
    const column = 'tokenHash' in selector ? 'token_hash' : 'id';
    const value = 'tokenHash' in selector ? selector.tokenHash : selector.reference;
    const row = (
      await this.pool.query<{ id: string; user_id: string; tenant_id: string; expires_at: string }>(
        `SELECT s.id,s.user_id,s.tenant_id,s.expires_at::text FROM identity_management_sessions s JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version WHERE s.${column}=$1 AND s.account_id=$2 AND s.source_session_id=$3 AND s.revoked_at IS NULL AND s.expires_at>now()`,
        [value, source.accountId, source.sessionId]
      )
    ).rows[0];
    return row
      ? {
          id: row.id,
          userId: row.user_id,
          tenantId: row.tenant_id,
          expiresAt: new Date(row.expires_at).toISOString()
        }
      : null;
  }
  async revoke(tokenHash: string, source: AccountAuthentication) {
    await this.pool.query(
      `WITH revoked AS (
      UPDATE identity_management_sessions SET revoked_at=now()
      WHERE token_hash=$1 AND account_id=$2 AND source_session_id=$3 AND revoked_at IS NULL RETURNING id,tenant_id,user_id,account_id
    ) INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
      SELECT tenant_id,user_id,'account',account_id,'account.management_session.revoke','management_session',id,'{}',now() FROM revoked`,
      [tokenHash, source.accountId, source.sessionId]
    );
  }
}
export class AccountManagementAuthority implements ManagementAuthority<AccountAuthentication> {
  constructor(
    private readonly pool: Pool,
    private readonly directory: RoleDirectoryStore
  ) {}
  subjectKey(source: AccountAuthentication) {
    return source.accountId;
  }
  async scopes(source: AccountAuthentication) {
    const identity = await readResourceIdentity(this.pool, { account: source });
    return Promise.all(
      (identity?.members ?? [])
        .filter((member) => member.kind !== 'personal')
        .map(async (member) => {
          const access = await this.directory.effectiveAccess(member.tenant_id, member.id);
          const kind = managementTenantKind(member.kind);
          return {
            userId: member.id,
            tenantId: member.tenant_id,
            name: member.name,
            roles: access.roles,
            permissions: access.permissions,
            ...(kind ? { kind } : {})
          };
        })
    );
  }
  async permits(scope: ManagementScope, permission: string) {
    return (
      await this.directory.effectiveAccess(scope.tenantId, scope.userId)
    ).permissions.includes(permission);
  }
}
export function createPgManagementSessions(pool: Pool, directory: RoleDirectoryStore) {
  return new ManagementSessionService(
    new PgManagementSessionStore(pool),
    new AccountManagementAuthority(pool, directory)
  );
}
