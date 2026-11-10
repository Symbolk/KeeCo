import { newEntityId } from '@keeco/ids';
import type { SqliteOwnerDatabase } from './account-store-sqlite.js';
import type { OutboundCredentialSealer } from './device-trust.js';

export interface AccountConnection {
  id: string;
  ownerId: string;
  accountId: string;
  deviceId: string | null;
  baseUrl: string;
  targetScope: string;
  instanceId?: string;
  state: 'connecting' | 'connected' | 'revocation_pending' | 'revoked';
}

// Match the reference that authorized both the link operation and its credential scope.
const linkBinding =
  'id=? AND owner_id=? AND remote_account_id=? AND device_id IS ? AND base_url=? AND target_scope=? AND instance_id IS ?';
function bindingValues(connection: AccountConnection) {
  return [
    connection.id,
    connection.ownerId,
    connection.accountId,
    connection.deviceId,
    connection.baseUrl,
    connection.targetScope,
    connection.instanceId ?? null
  ];
}

/** The link is a reference, never a merge, membership or new local login authority. */
export class SqliteAccountConnections {
  constructor(
    private readonly db: SqliteOwnerDatabase,
    private readonly sealer?: OutboundCredentialSealer
  ) {}

  private initialized: Promise<void> | undefined;
  private initialize(): Promise<void> {
    return (this.initialized ??= this.db
      .migrate('account-link-owner', 1, [
        {
          sql: 'SELECT 1 FROM identity_account_connections c WHERE NOT EXISTS(SELECT 1 FROM host_owner_legacy_accounts m WHERE m.account_id=c.local_account_id) LIMIT 1',
          expectRows: 0
        },
        {
          script: true,
          sql: `
        CREATE TABLE host_account_links_next (
          id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES host_owners(owner_id),
          remote_account_id TEXT NOT NULL,device_id TEXT,base_url TEXT NOT NULL,target_scope TEXT NOT NULL,
          state TEXT NOT NULL CHECK(state IN ('connecting','connected','revocation_pending','revoked')),
          revocation_secret TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,instance_id TEXT
        );
        INSERT INTO host_account_links_next
          SELECT c.id,m.owner_id,c.remote_account_id,c.device_id,c.base_url,c.target_scope,c.state,
            c.revocation_secret,c.created_at,c.updated_at,c.instance_id
          FROM identity_account_connections c JOIN host_owner_legacy_accounts m ON m.account_id=c.local_account_id;
        DROP TABLE identity_account_connections;
        ALTER TABLE host_account_links_next RENAME TO identity_account_connections;
        CREATE UNIQUE INDEX host_account_link_origin ON identity_account_connections(owner_id,base_url) WHERE state<>'revoked';
        CREATE UNIQUE INDEX host_account_link_instance ON identity_account_connections(owner_id,instance_id) WHERE state<>'revoked' AND instance_id IS NOT NULL;
        CREATE UNIQUE INDEX host_account_link_scope ON identity_account_connections(target_scope) WHERE state<>'revoked';
      `
        },
        { sql: 'SELECT * FROM pragma_foreign_key_check', expectRows: 0 }
      ])
      .catch((error: unknown) => {
        this.initialized = undefined;
        throw error;
      }));
  }

  async ready(): Promise<void> {
    await this.initialize();
    if (!this.sealer) throw new Error('本机密钥库不可用，无法安全保存设备授权。');
    await this.sealer.activeKeyId();
  }

  async list(ownerId: string): Promise<AccountConnection[]> {
    await this.initialize();
    const { rows } = await this.db.query(
      'SELECT * FROM identity_account_connections WHERE owner_id=? ORDER BY created_at',
      [ownerId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      ownerId: String(r.owner_id),
      accountId: String(r.remote_account_id),
      deviceId: r.device_id === null ? null : String(r.device_id),
      baseUrl: String(r.base_url),
      targetScope: String(r.target_scope),
      ...(r.instance_id == null ? {} : { instanceId: String(r.instance_id) }),
      state: r.state as AccountConnection['state']
    }));
  }

  async begin(input: Omit<AccountConnection, 'id' | 'state'>): Promise<AccountConnection> {
    const links = await this.list(input.ownerId);
    if (
      links.some(
        (link) =>
          link.state !== 'revoked' &&
          (link.baseUrl === input.baseUrl ||
            (input.instanceId && link.instanceId === input.instanceId))
      )
    )
      throw new Error('请先断开此服务的现有连接。');
    const connection = { ...input, id: newEntityId(), state: 'connecting' as const };
    const now = new Date().toISOString();
    await this.db.transaction([
      {
        sql: `INSERT INTO identity_account_connections(id,owner_id,remote_account_id,device_id,base_url,target_scope,instance_id,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'connecting',?,?)
        ON CONFLICT(id) DO UPDATE SET device_id=excluded.device_id,target_scope=excluded.target_scope,instance_id=excluded.instance_id,state='connecting',updated_at=excluded.updated_at`,
        params: [
          connection.id,
          input.ownerId,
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
        sql: `UPDATE identity_account_connections SET state='connected',revocation_secret=NULL,updated_at=? WHERE ${linkBinding} AND state='revocation_pending'`,
        params: [now, ...bindingValues(connection)],
        expectRows: 1
      },
      this.audit(connection, 'account.connection.activate', now)
    ]);
  }

  async recordDevice(connection: AccountConnection, deviceId: string): Promise<AccountConnection> {
    await this.db.transaction([
      {
        sql: `UPDATE identity_account_connections SET device_id=? WHERE ${linkBinding} AND device_id IS NULL AND state='revocation_pending'`,
        params: [deviceId, ...bindingValues(connection)],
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
        sql: `UPDATE identity_account_connections SET state='revocation_pending',revocation_secret=?,updated_at=? WHERE ${linkBinding} AND state<>'revoked'`,
        params: [sealed, now, ...bindingValues(connection)],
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
        `SELECT revocation_secret FROM identity_account_connections WHERE ${linkBinding} AND state='revocation_pending'`,
        bindingValues(connection)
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
        sql: `DELETE FROM identity_outbound_target_credentials WHERE target_scope=? AND EXISTS (
          SELECT 1 FROM identity_account_connections WHERE ${linkBinding} AND state<>'revoked'
        )`,
        params: [connection.targetScope, ...bindingValues(connection)]
      },
      {
        sql: `UPDATE identity_account_connections SET state='revoked',revocation_secret=NULL,updated_at=? WHERE ${linkBinding}`,
        params: [now, ...bindingValues(connection)],
        expectRows: 1
      },
      this.audit(connection, 'account.connection.revoke', now)
    ]);
  }

  private audit(connection: AccountConnection, action: string, now: string) {
    return {
      sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES('',NULL,'local-owner',?,?,'account_connection',?,?,?)",
      params: [
        connection.ownerId,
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
