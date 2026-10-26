import { newEntityId } from '@keeco/ids';
import type { SqliteOwnerDatabase } from './account-store-sqlite.js';
import type { OutboundCredentialSealer } from './device-trust.js';

export interface AccountConnection {
  id: string;
  localAccountId: string;
  accountId: string;
  deviceId: string | null;
  baseUrl: string;
  targetScope: string;
  instanceId?: string;
  state: 'connecting' | 'connected' | 'revocation_pending' | 'revoked';
}

/** The link is a reference, never a merge, membership or new local login authority. */
export class SqliteAccountConnections {
  constructor(
    private readonly db: SqliteOwnerDatabase,
    private readonly sealer?: OutboundCredentialSealer
  ) {}

  async ready(): Promise<void> {
    if (!this.sealer) throw new Error('本机密钥库不可用，无法安全保存设备授权。');
    await this.sealer.activeKeyId();
  }

  async list(localAccountId: string): Promise<AccountConnection[]> {
    const { rows } = await this.db.query(
      'SELECT * FROM identity_account_connections WHERE local_account_id=? ORDER BY created_at',
      [localAccountId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      localAccountId: String(r.local_account_id),
      accountId: String(r.remote_account_id),
      deviceId: r.device_id === null ? null : String(r.device_id),
      baseUrl: String(r.base_url),
      targetScope: String(r.target_scope),
      ...(r.instance_id == null ? {} : { instanceId: String(r.instance_id) }),
      state: r.state as AccountConnection['state']
    }));
  }

  async begin(input: Omit<AccountConnection, 'id' | 'state'>): Promise<AccountConnection> {
    const links = await this.list(input.localAccountId);
    if (
      links.some(
        (link) =>
          (!input.instanceId || link.instanceId === input.instanceId) &&
          link.accountId !== input.accountId
      )
    )
      throw new Error('本地主体已关联其他统一账号，请先单独处理数据归属。');
    const existing = links.find((c) => c.baseUrl === input.baseUrl);
    if (
      existing &&
      (existing.accountId !== input.accountId ||
        existing.instanceId !== input.instanceId ||
        existing.state !== 'revoked')
    )
      throw new Error('请先撤销原连接；关联其他账号需要单独处理本地数据归属。');
    const connection = {
      ...input,
      id: existing?.id ?? newEntityId(),
      state: 'connecting' as const
    };
    const now = new Date().toISOString();
    await this.db.transaction([
      {
        sql: `INSERT INTO identity_account_connections(id,local_account_id,remote_account_id,device_id,base_url,target_scope,instance_id,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'connecting',?,?)
        ON CONFLICT(id) DO UPDATE SET device_id=excluded.device_id,target_scope=excluded.target_scope,instance_id=excluded.instance_id,state='connecting',updated_at=excluded.updated_at`,
        params: [
          connection.id,
          input.localAccountId,
          input.accountId,
          input.deviceId,
          input.baseUrl,
          input.targetScope,
          input.instanceId ?? null,
          now,
          now
        ]
      },
      this.audit(connection, 'account.connection.begin', now)
    ]);
    return connection;
  }

  async activate(connection: AccountConnection): Promise<void> {
    const now = new Date().toISOString();
    await this.db.transaction([
      {
        sql: "UPDATE identity_account_connections SET state='connected',revocation_secret=NULL,updated_at=? WHERE id=? AND device_id IS ? AND state='revocation_pending'",
        params: [now, connection.id, connection.deviceId],
        expectRows: 1
      },
      this.audit(connection, 'account.connection.activate', now)
    ]);
  }

  async recordDevice(connection: AccountConnection, deviceId: string): Promise<AccountConnection> {
    await this.db.transaction([
      {
        sql: "UPDATE identity_account_connections SET device_id=? WHERE id=? AND device_id IS NULL AND state='revocation_pending'",
        params: [deviceId, connection.id],
        expectRows: 1
      }
    ]);
    return { ...connection, deviceId };
  }

  async suspend(connection: AccountConnection, deviceKey: string): Promise<void> {
    await this.ready();
    const sealed = await this.sealer!.seal(deviceKey, new TextEncoder().encode(connection.id));
    const now = new Date().toISOString();
    // The retry proof is sealed for revocation only. Normal outbound access ends atomically.
    await this.db.transaction([
      {
        sql: "UPDATE identity_account_connections SET state='revocation_pending',revocation_secret=?,updated_at=? WHERE id=? AND device_id IS ?",
        params: [sealed, now, connection.id, connection.deviceId],
        expectRows: 1
      },
      {
        sql: 'DELETE FROM identity_outbound_target_credentials WHERE target_scope=?',
        params: [connection.targetScope]
      },
      this.audit(connection, 'account.connection.suspend', now)
    ]);
  }

  async revocationKey(connection: AccountConnection): Promise<string | null> {
    const row = (
      await this.db.query(
        'SELECT revocation_secret FROM identity_account_connections WHERE id=? AND local_account_id=?',
        [connection.id, connection.localAccountId]
      )
    ).rows[0];
    if (!row?.revocation_secret) return null;
    await this.ready();
    return this.sealer!.unseal(
      String(row.revocation_secret),
      new TextEncoder().encode(connection.id)
    );
  }

  async finish(connection: AccountConnection): Promise<void> {
    const now = new Date().toISOString();
    await this.db.transaction([
      {
        sql: "UPDATE identity_account_connections SET state='revoked',revocation_secret=NULL,updated_at=? WHERE id=? AND device_id IS ?",
        params: [now, connection.id, connection.deviceId],
        expectRows: 1
      },
      {
        sql: 'DELETE FROM identity_outbound_target_credentials WHERE target_scope=?',
        params: [connection.targetScope]
      },
      this.audit(connection, 'account.connection.revoke', now)
    ]);
  }

  private audit(connection: AccountConnection, action: string, now: string) {
    return {
      sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES('',NULL,'account',?,?,'account_connection',?,?,?)",
      params: [
        connection.localAccountId,
        action,
        connection.id,
        JSON.stringify({
          accountId: connection.accountId,
          deviceId: connection.deviceId,
          baseUrl: connection.baseUrl
        }),
        now
      ]
    };
  }
}
