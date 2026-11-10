import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import { newSessionToken, verifyPasswordDetailed } from './password.js';
import { hashSessionToken } from './store.js';
import { readAuthenticatedAccount, type AccountAuthentication } from './account-authentication.js';
import { readResourceIdentity } from './resource-identity.js';
import { permissionOperationClass } from './operation-policy.js';
import { LoginThrottle } from './throttle.js';
import type { RoleDirectoryStore } from './role-directory.js';
import type { AccountPrincipal } from './account-identity.js';

export interface ManagementScope {
  userId: string;
  tenantId: string;
  name: string;
  roles: string[];
}
export class ManagementSessionError extends Error {
  readonly statusCode: number;
  constructor(
    readonly code:
      'management_denied' | 'management_reauthentication_failed' | 'management_login_locked'
  ) {
    super(code);
    this.statusCode = code === 'management_login_locked' ? 429 : 403;
  }
}

/** Management proof supplements one live account login; it never replaces it.
 * Every read rechecks membership and directory grants, including device blocks. */
export class ManagementSessionService {
  private readonly throttle = new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 });
  constructor(
    private readonly pool: Pool,
    private readonly directory: RoleDirectoryStore
  ) {}

  async scopes(principal: Pick<AccountPrincipal, 'authentication'>): Promise<ManagementScope[]> {
    const identity = await readResourceIdentity(this.pool, { account: principal.authentication });
    const scopes: ManagementScope[] = [];
    for (const member of identity?.members ?? []) {
      if (member.kind === 'personal') continue;
      const { permissions, roles } = await this.directory.effectiveAccess(
        member.tenant_id,
        member.id
      );
      if (permissions.some((code) => permissionOperationClass(code) === 'management'))
        scopes.push({ userId: member.id, tenantId: member.tenant_id, name: member.name, roles });
    }
    return scopes;
  }

  async issue(principal: AccountPrincipal, tenantId: string, password?: string) {
    const source = principal.authentication;
    if (password !== undefined && this.throttle.status(source.accountId).locked)
      throw new ManagementSessionError('management_login_locked');
    const scope = (await this.scopes(principal)).find((item) => item.tenantId === tenantId);
    if (!scope) throw new ManagementSessionError('management_denied');
    const credential = (
      await this.pool.query<{ password_hash: string; version: string }>(
        'SELECT password_hash,version::text FROM identity_account_credentials WHERE account_id=$1',
        [source.accountId]
      )
    ).rows[0];
    if (!credential) throw new ManagementSessionError('management_denied');
    // Ordinary Web entry derives a separate audience credential from the live
    // account session. A supplied legacy step-up proof must still be valid.
    if (
      password !== undefined &&
      !(await verifyPasswordDetailed(password, credential.password_hash))
    ) {
      this.throttle.recordFailure(source.accountId);
      throw new ManagementSessionError('management_reauthentication_failed');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (!(await readAuthenticatedAccount(client, source, true)))
        throw new ManagementSessionError('management_denied');
      const version = await client.query(
        'SELECT 1 FROM identity_account_credentials WHERE account_id=$1 AND version=$2',
        [source.accountId, credential.version]
      );
      if (!version.rowCount) throw new ManagementSessionError('management_denied');
      const token = `mgs_${newSessionToken()}`;
      const id = newEntityId();
      const expiresAt = new Date(
        Math.min(Date.now() + 15 * 60_000, Date.parse(principal.session.expiresAt))
      ).toISOString();
      await client.query(
        'INSERT INTO identity_management_sessions(id,account_id,source_session_id,user_id,tenant_id,token_hash,expires_at,credential_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [
          id,
          source.accountId,
          source.sessionId,
          scope.userId,
          scope.tenantId,
          hashSessionToken(token),
          expiresAt,
          credential.version
        ]
      );
      await client.query(
        `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES($1,$2,'account',$3,'account.management_session.issue','management_session',$4,'{}',now())`,
        [scope.tenantId, scope.userId, source.accountId, id]
      );
      await client.query('COMMIT');
      this.throttle.reset(source.accountId);
      return { token, expiresAt, scope };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async resolve(
    token: string,
    principal: AccountPrincipal
  ): Promise<(ManagementScope & { expiresAt: string; credentialReference: string }) | null> {
    if (!token.startsWith('mgs_')) return null;
    const row = (
      await this.pool.query<{ id: string; user_id: string; tenant_id: string; expires_at: string }>(
        `SELECT s.id,s.user_id,s.tenant_id,s.expires_at::text FROM identity_management_sessions s JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version WHERE s.token_hash=$1 AND s.account_id=$2 AND s.source_session_id=$3 AND s.revoked_at IS NULL AND s.expires_at>now()`,
        [
          hashSessionToken(token),
          principal.authentication.accountId,
          principal.authentication.sessionId
        ]
      )
    ).rows[0];
    if (!row) return null;
    const scope =
      (await this.scopes(principal)).find(
        (item) => item.userId === row.user_id && item.tenantId === row.tenant_id
      ) ?? null;
    if (!scope) await this.revoke(token, principal);
    return scope
      ? { ...scope, expiresAt: new Date(row.expires_at).toISOString(), credentialReference: row.id }
      : null;
  }

  /** Server-internal durable reference; callers still prove the EXACT live source account session. */
  async resolveReference(
    reference: string,
    authentication: AccountAuthentication
  ): Promise<(ManagementScope & { expiresAt: string; credentialReference: string }) | null> {
    if (!(await readAuthenticatedAccount(this.pool, authentication))) return null;
    const row = (
      await this.pool.query<{ id: string; user_id: string; tenant_id: string; expires_at: string }>(
        'SELECT s.id,s.user_id,s.tenant_id,s.expires_at::text FROM identity_management_sessions s JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version WHERE s.id=$1 AND s.account_id=$2 AND s.source_session_id=$3 AND s.revoked_at IS NULL AND s.expires_at>now()',
        [reference, authentication.accountId, authentication.sessionId]
      )
    ).rows[0];
    if (!row) return null;
    const scope = (await this.scopes({ authentication })).find(
      (item) => item.userId === row.user_id && item.tenantId === row.tenant_id
    );
    return scope
      ? { ...scope, expiresAt: new Date(row.expires_at).toISOString(), credentialReference: row.id }
      : null;
  }

  async permits(scope: ManagementScope, permission: string): Promise<boolean> {
    return (
      await this.directory.effectiveAccess(scope.tenantId, scope.userId)
    ).permissions.includes(permission);
  }

  async revoke(token: string, principal: AccountPrincipal): Promise<void> {
    await this.pool.query(
      `WITH revoked AS (
      UPDATE identity_management_sessions SET revoked_at=now()
      WHERE token_hash=$1 AND account_id=$2 AND source_session_id=$3 AND revoked_at IS NULL
      RETURNING id,tenant_id,user_id,account_id
    ) INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
      SELECT tenant_id,user_id,'account',account_id,'account.management_session.revoke','management_session',id,'{}',now() FROM revoked`,
      [
        hashSessionToken(token),
        principal.authentication.accountId,
        principal.authentication.sessionId
      ]
    );
  }
}
