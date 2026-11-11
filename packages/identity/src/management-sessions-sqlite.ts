import type { SqliteOwnerDatabase } from './account-store-sqlite.js';
import { ManagementSessionError, type ManagementSessionStore } from './management-sessions.js';
import type { LocalManagementAuthentication } from './management-authority-local.js';

/** Existing host sessions and management references stay in the same owner database.
 * Keep the original migration namespace/table so already-issued references survive upgrade. */
export class SqliteHostManagementSessionStore implements ManagementSessionStore<LocalManagementAuthentication> {
  private constructor(private readonly db: SqliteOwnerDatabase) {}
  static async open(db: SqliteOwnerDatabase) {
    await db.migrate('local-management-credentials', 1, [
      {
        sql: `CREATE TABLE local_management_sessions (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES host_owners(owner_id),
      source_token_hash TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    )`
      }
    ]);
    return new SqliteHostManagementSessionStore(db);
  }
  private live(source: LocalManagementAuthentication) {
    return {
      sql: `SELECT 1 FROM host_access_sessions s JOIN host_owners h ON h.owner_id=s.owner_id
        JOIN identity_users u ON u.id=h.owner_user_id AND u.tenant_id=h.tenant_id AND u.status='active'
        JOIN identity_tenants t ON t.id=h.tenant_id AND t.status='active'
        WHERE s.id=? AND s.owner_id=? AND h.owner_user_id=? AND h.tenant_id=?
        AND s.token_hash IN (?,?) AND s.revoked_at IS NULL AND s.expires_at>?`,
      params: [
        source.sessionId,
        source.ownerId,
        source.userId,
        source.tenantId,
        source.sourceTokenHash,
        'browser:' + source.sourceTokenHash,
        new Date().toISOString()
      ]
    };
  }
  async credential(source: LocalManagementAuthentication) {
    const check = this.live(source);
    return (await this.db.query(check.sql, check.params)).rows.length
      ? { version: 'host-session', passwordHash: null }
      : null;
  }
  private audit(
    source: LocalManagementAuthentication,
    id: string,
    action: string,
    at: string,
    tenantId: string
  ) {
    return {
      sql: `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES (?,?,'local-owner',?,?,'management_session',?,?,?)`,
      params: [
        source.tenantId,
        source.userId,
        source.ownerId,
        action,
        id,
        JSON.stringify({ tenantId }),
        at
      ]
    };
  }
  async create(
    input: Parameters<ManagementSessionStore<LocalManagementAuthentication>['create']>[0]
  ) {
    if (input.credentialVersion !== 'host-session')
      throw new ManagementSessionError('management_denied');
    const at = new Date().toISOString();
    await this.db.transaction([
      { ...this.live(input.source), expectRows: 1 },
      {
        sql: 'INSERT INTO local_management_sessions(id,owner_id,source_token_hash,tenant_id,token_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?)',
        params: [
          input.id,
          input.source.ownerId,
          input.source.sourceTokenHash,
          input.scope.tenantId,
          input.tokenHash,
          at,
          input.expiresAt
        ]
      },
      this.audit(input.source, input.id, 'host.management_session.issue', at, input.scope.tenantId)
    ]);
  }
  async find(
    selector: { tokenHash: string } | { reference: string },
    source: LocalManagementAuthentication
  ) {
    if (!(await this.credential(source))) return null;
    const column = 'tokenHash' in selector ? 'token_hash' : 'id';
    const value = 'tokenHash' in selector ? selector.tokenHash : selector.reference;
    const row = (
      await this.db.query(
        `SELECT id,tenant_id,expires_at FROM local_management_sessions WHERE ${column}=? AND owner_id=? AND source_token_hash=? AND revoked_at IS NULL AND expires_at>?`,
        [value, source.ownerId, source.sourceTokenHash, new Date().toISOString()]
      )
    ).rows[0];
    return row
      ? {
          id: String(row.id),
          userId: source.userId,
          tenantId: String(row.tenant_id),
          expiresAt: String(row.expires_at)
        }
      : null;
  }
  async revoke(tokenHash: string, source: LocalManagementAuthentication) {
    await this.db.coordinate('management-session:' + tokenHash, async () => {
      const row = (
        await this.db.query(
          'SELECT id,tenant_id FROM local_management_sessions WHERE token_hash=? AND owner_id=? AND source_token_hash=? AND revoked_at IS NULL',
          [tokenHash, source.ownerId, source.sourceTokenHash]
        )
      ).rows[0];
      if (!row) return;
      const at = new Date().toISOString();
      await this.db.transaction([
        {
          sql: 'UPDATE local_management_sessions SET revoked_at=? WHERE id=? AND revoked_at IS NULL',
          params: [at, String(row.id)],
          expectRows: 1
        },
        this.audit(
          source,
          String(row.id),
          'host.management_session.revoke',
          at,
          String(row.tenant_id)
        )
      ]);
    });
  }
}
