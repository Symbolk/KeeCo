import { SqliteAccountConnections } from './account-connections-sqlite.js';
import { newEntityId } from '@keeco/ids';
import type { PrincipalView } from '@keeco/contracts';
import type { SqliteOwnerDatabase, SqliteOwnerStatement } from './account-store-sqlite.js';
import { applyIdentitySqliteMigrations } from './sqlite-schema.js';
import {
  assertIdentityCryptoShape,
  requireDefaultIdentityCrypto,
  type IdentityCryptoPort
} from './platform-crypto.js';
import type { OutboundCredentialSealer } from './device-trust.js';

export interface LocalOwner {
  readonly kind: 'local-owner';
  readonly ownerId: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly deviceId: string;
  readonly deviceName: string;
}

export interface LocalOwnerSession {
  readonly owner: LocalOwner;
  readonly session: { readonly id: string; readonly expiresAt: string };
}

export interface LocalOwnerStoreOptions {
  readonly sessionTtlMs: number;
  readonly deviceName: string;
  readonly crypto?: IdentityCryptoPort;
  readonly sealer: OutboundCredentialSealer;
  readonly now?: () => Date;
}

/** Device-host authority. It neither creates nor authenticates an account. */
export class SqliteLocalOwnerStore {
  private readonly crypto: IdentityCryptoPort;
  private readonly now: () => Date;
  private readonly links: SqliteAccountConnections;

  private constructor(
    private readonly db: SqliteOwnerDatabase,
    private readonly options: LocalOwnerStoreOptions
  ) {
    if (!Number.isSafeInteger(options.sessionTtlMs) || options.sessionTtlMs <= 0)
      throw new Error('local_owner_session_ttl_invalid');
    this.crypto = options.crypto ?? requireDefaultIdentityCrypto();
    assertIdentityCryptoShape(this.crypto);
    this.now = options.now ?? (() => new Date());
    this.links = new SqliteAccountConnections(db, options.sealer);
  }

  static async open(
    db: SqliteOwnerDatabase,
    options: LocalOwnerStoreOptions
  ): Promise<SqliteLocalOwnerStore> {
    await applyIdentitySqliteMigrations(db);
    return new SqliteLocalOwnerStore(db, options);
  }

  async current(): Promise<LocalOwner | null> {
    const row = (
      await this.db.query(`SELECT h.*,u.status AS user_status,t.status AS tenant_status
      FROM host_owners h JOIN identity_users u ON u.id=h.owner_user_id AND u.tenant_id=h.tenant_id
      JOIN identity_tenants t ON t.id=h.tenant_id WHERE h.singleton=1`)
    ).rows[0];
    if (!row) return null;
    if (row.user_status !== 'active' || row.tenant_status !== 'active')
      throw new Error('local_owner_inactive');
    return {
      kind: 'local-owner',
      ownerId: String(row.owner_id),
      tenantId: String(row.tenant_id),
      userId: String(row.owner_user_id),
      deviceId: String(row.device_id),
      deviceName: String(row.device_name)
    };
  }

  /** One atomic ownership decision; no resource key, password or old session is rewritten. */
  async ensure(): Promise<LocalOwner> {
    return this.db
      .coordinate<LocalOwner>('host-owner-bootstrap', async () => {
        const existing = await this.current();
        if (existing) {
          await this.verifyDevice(existing);
          return existing;
        }
        const legacy = (
          await this.db.query(`SELECT d.account_id,a.owner_user_id,u.tenant_id,
        a.status AS account_status,u.status AS user_status,t.status AS tenant_status
        FROM identity_local_defaults d LEFT JOIN identity_accounts a ON a.id=d.account_id
        LEFT JOIN identity_users u ON u.id=a.owner_user_id LEFT JOIN identity_tenants t ON t.id=u.tenant_id
        WHERE d.singleton=1`)
        ).rows[0];
        if (
          legacy &&
          (legacy.account_status !== 'active' ||
            legacy.user_status !== 'active' ||
            legacy.tenant_status !== 'active')
        )
          throw new Error('local_owner_legacy_identity_invalid');
        // An orphaned identity database is not a fresh installation. Do not silently create a replacement.
        if (
          !legacy &&
          (
            await this.db.query(
              'SELECT 1 FROM identity_accounts UNION ALL SELECT 1 FROM identity_users LIMIT 1'
            )
          ).rows.length
        )
          throw new Error('local_owner_legacy_identity_ambiguous');
        const ownerId = newEntityId();
        const tenantId = legacy ? String(legacy.tenant_id) : newEntityId();
        const userId = legacy ? String(legacy.owner_user_id) : newEntityId();
        const hasPeerDevices =
          (
            await this.db.query(
              "SELECT 1 FROM sqlite_master WHERE type='table' AND name='identity_peer_devices'"
            )
          ).rows.length > 0;
        const peerDevices =
          legacy && hasPeerDevices
            ? (
                await this.db.query(
                  `WITH RECURSIVE prior(id,depth) AS (
                SELECT ?,0 UNION ALL SELECT h.old_account_id,p.depth+1
                FROM identity_account_id_history h JOIN prior p ON h.new_account_id=p.id WHERE p.depth<16
              ) SELECT id FROM identity_peer_devices WHERE account_id IN (SELECT id FROM prior)`,
                  [String(legacy.account_id)]
                )
              ).rows
            : [];
        if (peerDevices.length > 1) throw new Error('local_owner_device_identity_ambiguous');
        const peerDevice = peerDevices[0];
        const deviceId = peerDevice ? String(peerDevice.id) : newEntityId();
        const now = this.now().toISOString();
        const key = this.crypto.randomUrlSafeToken();
        await this.options.sealer.activeKeyId();
        const sealed = await this.options.sealer.seal(key, new TextEncoder().encode(deviceId));
        const writes: SqliteOwnerStatement[] = [];
        if (!legacy)
          writes.push(
            {
              sql: "INSERT INTO identity_tenants(id,name,kind,status,created_at) VALUES (?,'','personal','active',?)",
              params: [tenantId, now]
            },
            {
              sql: "INSERT INTO identity_users(id,tenant_id,email,display_name,status,password_hash,created_at,updated_at) VALUES (?,?,'','','active','unusable:local-owner',?,?)",
              params: [userId, tenantId, now, now]
            }
          );
        writes.push(
          {
            sql: 'INSERT INTO host_owners(singleton,owner_id,tenant_id,owner_user_id,device_id,device_name,created_at) VALUES(1,?,?,?,?,?,?)',
            params: [ownerId, tenantId, userId, deviceId, this.options.deviceName, now]
          },
          {
            sql: 'INSERT INTO host_device_keys(device_id,key_hash,sealed_key,created_at) VALUES(?,?,?,?)',
            params: [deviceId, this.crypto.sha256Hex(key), sealed, now]
          }
        );
        if (legacy) {
          writes.push({
            sql: 'INSERT INTO host_owner_legacy_accounts(account_id,owner_id,migrated_at) VALUES(?,?,?)',
            params: [String(legacy.account_id), ownerId, now]
          });
          // Only identity's completed merge history establishes older aliases.
          writes.push({
            sql: `WITH RECURSIVE prior(id,depth) AS (
          SELECT ?,0 UNION ALL SELECT h.old_account_id,p.depth+1 FROM identity_account_id_history h
          JOIN prior p ON h.new_account_id=p.id WHERE p.depth<16
        ) INSERT INTO host_owner_legacy_accounts(account_id,owner_id,migrated_at)
          SELECT DISTINCT a.id,?,? FROM prior p JOIN identity_accounts a ON a.id=p.id
          WHERE p.depth>0 ON CONFLICT(account_id) DO NOTHING`,
            params: [String(legacy.account_id), ownerId, now]
          });
        }
        writes.push({
          sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES (?,?,'local-owner',?,'host.owner.initialize','local-owner',?,?,?)",
          params: [
            tenantId,
            userId,
            ownerId,
            ownerId,
            JSON.stringify({ legacyAccountId: legacy?.account_id ?? null }),
            now
          ]
        });
        await this.db.transaction(writes);
        return {
          kind: 'local-owner',
          ownerId,
          tenantId,
          userId,
          deviceId,
          deviceName: this.options.deviceName
        };
      })
      .catch(async (error: unknown) => {
        // Another process may have won after our first read. Recheck outside
        // the coordination scope, without recursing into its non-reentrant lock.
        const winner = await this.current();
        if (!winner) throw error;
        await this.verifyDevice(winner);
        return winner;
      });
  }

  async resolve(token: string): Promise<LocalOwnerSession | null> {
    const row = (
      await this.db.query(
        'SELECT id,owner_id,expires_at FROM host_access_sessions WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?',
        [this.crypto.sha256Hex(token), this.now().toISOString()]
      )
    ).rows[0];
    if (!row) return null;
    const owner = await this.current();
    if (owner) await this.verifyDevice(owner);
    return owner && owner.ownerId === row.owner_id
      ? { owner, session: { id: String(row.id), expiresAt: String(row.expires_at) } }
      : null;
  }

  private async verifyDevice(owner: LocalOwner): Promise<void> {
    const row = (
      await this.db.query('SELECT key_hash,sealed_key FROM host_device_keys WHERE device_id=?', [
        owner.deviceId
      ])
    ).rows[0];
    if (!row) throw new Error('local_owner_device_key_unavailable');
    const key = await this.options.sealer.unseal(
      String(row.sealed_key),
      new TextEncoder().encode(owner.deviceId)
    );
    if (this.crypto.sha256Hex(key) !== row.key_hash)
      throw new Error('local_owner_device_key_invalid');
  }

  /** Only known, non-revoked local cookies can resume; foreign cookies never switch ownership. */
  async canResume(token: string): Promise<boolean> {
    const hash = this.crypto.sha256Hex(token);
    const local = (
      await this.db.query(
        `SELECT 1 FROM host_access_sessions s JOIN host_owners h ON h.owner_id=s.owner_id
        JOIN identity_users u ON u.id=h.owner_user_id AND u.tenant_id=h.tenant_id AND u.status='active'
        JOIN identity_tenants t ON t.id=h.tenant_id AND t.status='active'
        WHERE s.token_hash=? AND s.revoked_at IS NULL`,
        [hash]
      )
    ).rows.length;
    if (local) return true;
    return (
      (
        await this.db.query(
          `SELECT 1 FROM identity_account_sessions s
      JOIN host_owner_legacy_accounts m ON m.account_id=s.account_id
      JOIN host_owners h ON h.owner_id=m.owner_id
      JOIN identity_users u ON u.id=h.owner_user_id AND u.tenant_id=h.tenant_id AND u.status='active'
      JOIN identity_tenants t ON t.id=h.tenant_id AND t.status='active'
      JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version
      WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.authenticated_by='local-default'
      AND NOT EXISTS(SELECT 1 FROM identity_login_devices d WHERE d.id=s.device_id AND d.blocked_at IS NOT NULL)`,
          [hash]
        )
      ).rows.length === 1
    );
  }

  async bootstrap(metadata: {
    ip: string | null;
    userAgent: string | null;
  }): Promise<LocalOwnerSession & { token: string }> {
    const owner = await this.ensure();
    const token = this.crypto.randomUrlSafeToken();
    const now = this.now();
    const session = {
      id: newEntityId(),
      expiresAt: new Date(now.getTime() + this.options.sessionTtlMs).toISOString()
    };
    await this.db.query(
      "INSERT INTO host_access_sessions(id,owner_id,token_hash,authenticated_by,created_at,expires_at,ip,user_agent) VALUES(?,?,?,'local-host',?,?,?,?)",
      [
        session.id,
        owner.ownerId,
        this.crypto.sha256Hex(token),
        now.toISOString(),
        session.expiresAt,
        metadata.ip,
        metadata.userAgent
      ]
    );
    return { owner, token, session };
  }

  async view(owner: LocalOwner): Promise<Extract<PrincipalView, { kind: 'local-owner' }>> {
    return {
      kind: 'local-owner',
      ownerId: owner.ownerId,
      deviceId: owner.deviceId,
      deviceName: owner.deviceName,
      accountLinks: (await this.links.list(owner.ownerId)).map((link) => ({
        linkId: link.id,
        accountId: link.accountId,
        displayName: '',
        authority: link.baseUrl,
        state: link.state === 'connected' ? ('active' as const) : ('disconnected' as const)
      }))
    };
  }
}
