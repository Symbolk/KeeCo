import { applyDomainMigrations } from '@keeco/storage/driver';
import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase, SqliteStatement } from '@keeco/storage/local';
import {
  BrandingError,
  defaultProfile,
  normalizeHostname,
  type Profile,
  type Asset,
  type AssetMetadata,
  type AssetSlot,
  type BrandingStore,
  type BrandingTransactor,
  type BrandingTx,
  type BrandingAuditWriter,
  type BrandingAuditEntry,
  type BrandingHostResolver,
  type UpdateProfileCommand
} from '@keeco/branding';

class BrandingTransaction implements BrandingTx {
  readonly brandingTx = 'branding-tx';
  readonly statements: SqliteStatement[] = [];
  active = true;
  constructor(readonly database: SqliteDatabase) {}
}
const missing = (asset = false) =>
  new BrandingError(
    'not_found',
    asset ? 'branding_asset_not_found' : 'branding_profile_not_found',
    asset ? 'Branding asset not found.' : 'Branding profile not found.'
  );
const metadata = (value: string): AssetMetadata => {
  const row = JSON.parse(value) as AssetMetadata;
  return { ...row, updatedAt: new Date(row.updatedAt) };
};

/** Asset chunks are invisible until their manifest and audit commit together. */
export class SqliteBranding
  implements BrandingStore, BrandingTransactor, BrandingAuditWriter, BrandingHostResolver
{
  private constructor(private readonly database: SqliteDatabase) {}
  static async open(database: SqliteDatabase) {
    await applyDomainMigrations(database, 'platform-branding', [
      {
        version: 1,
        statements: [
          {
            sql: `CREATE TABLE platform_branding_profiles(host_id TEXT PRIMARY KEY REFERENCES platform_login_hosts(id),
        revision INTEGER NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)))`
          },
          {
            sql: `CREATE TABLE platform_branding_assets(host_id TEXT NOT NULL REFERENCES platform_login_hosts(id),slot TEXT NOT NULL,
        snapshot_id TEXT NOT NULL,metadata TEXT NOT NULL CHECK(json_valid(metadata)),sha256 TEXT NOT NULL,PRIMARY KEY(host_id,slot))`
          },
          {
            sql: `CREATE TABLE branding_asset_chunks(snapshot_id TEXT NOT NULL,ordinal INTEGER NOT NULL,bytes TEXT NOT NULL,
        PRIMARY KEY(snapshot_id,ordinal))`
          },
          {
            sql: `CREATE TABLE branding_audit_log(seq INTEGER PRIMARY KEY AUTOINCREMENT,tenant_id TEXT NOT NULL,actor_user_id TEXT NOT NULL,
        action TEXT NOT NULL,resource_type TEXT NOT NULL,resource_id TEXT NOT NULL,ip_address TEXT NOT NULL,user_agent TEXT NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL)`
          }
        ]
      },
      {
        version: 2,
        statements: [
          { sql: 'ALTER TABLE branding_audit_log ADD COLUMN id TEXT' },
          {
            sql: 'CREATE UNIQUE INDEX branding_audit_log_identity ON branding_audit_log(id) WHERE id IS NOT NULL'
          }
        ]
      }
    ]);
    const result = new SqliteBranding(database);
    await database.coordinate('platform-branding', async () => {
      await result.collectChunks();
      const hosts = (
        await database.query(
          `SELECT id FROM platform_login_hosts WHERE id NOT IN (SELECT host_id FROM platform_branding_profiles)`
        )
      ).rows;
      for (const host of hosts) await database.transaction([brandProfileSeed(String(host.id))]);
    });
    return result;
  }
  private async collectChunks() {
    await this.database.query(
      'DELETE FROM branding_asset_chunks WHERE snapshot_id NOT IN (SELECT snapshot_id FROM platform_branding_assets)'
    );
  }
  private stage(tx: BrandingTx, statements: SqliteStatement[]) {
    if (!(tx instanceof BrandingTransaction) || tx.database !== this.database || !tx.active)
      throw Error('foreign_or_closed_branding_transaction');
    tx.statements.push(...statements);
  }
  async within<T>(work: (tx: BrandingTx) => Promise<T>) {
    return this.database.coordinate('platform-branding', async () => {
      const tx = new BrandingTransaction(this.database);
      try {
        const result = await work(tx);
        if (tx.statements.length) await this.database.transaction(tx.statements);
        return result;
      } finally {
        tx.active = false;
        // Unreferenced data is staging only; cleanup never erases a published manifest.
        await this.collectChunks();
      }
    });
  }
  async getProfile(hostId: string, tx?: BrandingTx): Promise<Profile> {
    if (!tx) return this.database.coordinate('platform-branding', () => this.readProfile(hostId));
    this.stage(tx, []);
    return this.readProfile(hostId);
  }
  private async readProfile(hostId: string): Promise<Profile> {
    const row = (
      await this.database.query('SELECT record FROM platform_branding_profiles WHERE host_id=?', [
        hostId
      ])
    ).rows[0];
    if (!row) throw missing();
    const profile = JSON.parse(String(row.record)) as Profile;
    const assets: Profile['assets'] = {};
    for (const asset of (
      await this.database.query(
        'SELECT slot,metadata FROM platform_branding_assets WHERE host_id=? ORDER BY slot',
        [hostId]
      )
    ).rows)
      assets[String(asset.slot) as AssetSlot] = metadata(String(asset.metadata));
    return { ...profile, updatedAt: new Date(profile.updatedAt), assets };
  }
  async updateProfile(
    hostId: string,
    command: UpdateProfileCommand,
    _actorId: string,
    tx?: BrandingTx
  ): Promise<Profile> {
    if (!tx) return this.within((scope) => this.updateProfile(hostId, command, _actorId, scope));
    const current = await this.getProfile(hostId, tx);
    const profile = {
      ...current,
      ...command,
      revision: current.revision + 1,
      updatedAt: new Date()
    };
    this.stage(tx, [
      {
        sql: 'UPDATE platform_branding_profiles SET revision=?,record=? WHERE host_id=? AND revision=?',
        params: [
          profile.revision,
          JSON.stringify({ ...profile, assets: {} }),
          hostId,
          current.revision
        ],
        expectRows: 1
      }
    ]);
    return profile;
  }
  async getAsset(hostId: string, slot: AssetSlot, _tx?: BrandingTx): Promise<Asset> {
    const read = async () => {
      const row = (
        await this.database.query(
          'SELECT snapshot_id,metadata,sha256 FROM platform_branding_assets WHERE host_id=? AND slot=?',
          [hostId, slot]
        )
      ).rows[0];
      if (!row) throw missing(true);
      const chunks: Buffer[] = [];
      let after = -1;
      for (;;) {
        const page = (
          await this.database.query(
            'SELECT ordinal,bytes FROM branding_asset_chunks WHERE snapshot_id=? AND ordinal>? ORDER BY ordinal LIMIT 8',
            [String(row.snapshot_id), after]
          )
        ).rows;
        if (!page.length) break;
        for (const chunk of page) chunks.push(Buffer.from(String(chunk.bytes), 'base64'));
        after = Number(page.at(-1)!.ordinal);
      }
      const content = Buffer.concat(chunks);
      const meta = metadata(String(row.metadata));
      if (
        content.length !== meta.byteSize ||
        createHash('sha256').update(content).digest('hex') !== row.sha256
      )
        throw new BrandingError(
          'internal',
          'branding_unavailable',
          'Stored branding asset is corrupt.'
        );
      return { ...meta, content: new Uint8Array(content), sha256: String(row.sha256) };
    };
    if (_tx) {
      this.stage(_tx, []);
      return read();
    }
    return this.database.coordinate('platform-branding', read);
  }
  async putAsset(
    hostId: string,
    asset: Asset,
    _actorId: string,
    tx?: BrandingTx
  ): Promise<AssetMetadata> {
    if (!tx) return this.within((scope) => this.putAsset(hostId, asset, _actorId, scope));
    this.stage(tx, []);
    if (
      !(await this.database.query('SELECT 1 FROM platform_login_hosts WHERE id=?', [hostId])).rows
        .length
    )
      throw new BrandingError(
        'conflict',
        'branding_host_unavailable',
        'Branding host does not exist.'
      );
    const current = (
      await this.database.query(
        'SELECT metadata FROM platform_branding_assets WHERE host_id=? AND slot=?',
        [hostId, asset.slot]
      )
    ).rows[0];
    const next: AssetMetadata = {
      slot: asset.slot,
      contentType: asset.contentType,
      byteSize: asset.byteSize,
      revision: current ? metadata(String(current.metadata)).revision + 1 : 1,
      updatedAt: new Date()
    };
    const snapshot = newEntityId();
    for (let offset = 0, ordinal = 0; offset < asset.content.length; offset += 64 * 1024, ordinal++)
      await this.database.query(
        'INSERT INTO branding_asset_chunks(snapshot_id,ordinal,bytes) VALUES(?,?,?)',
        [
          snapshot,
          ordinal,
          Buffer.from(asset.content.subarray(offset, offset + 64 * 1024)).toString('base64')
        ]
      );
    this.stage(tx, [
      {
        sql: `INSERT INTO platform_branding_assets(host_id,slot,snapshot_id,metadata,sha256) VALUES(?,?,?,?,?)
      ON CONFLICT(host_id,slot) DO UPDATE SET snapshot_id=excluded.snapshot_id,metadata=excluded.metadata,sha256=excluded.sha256`,
        params: [hostId, asset.slot, snapshot, JSON.stringify(next), asset.sha256]
      }
    ]);
    return next;
  }
  async deleteAsset(hostId: string, slot: AssetSlot, tx?: BrandingTx): Promise<void> {
    if (!tx) return this.within((scope) => this.deleteAsset(hostId, slot, scope));
    if (
      !(
        await this.database.query(
          'SELECT 1 FROM platform_branding_assets WHERE host_id=? AND slot=?',
          [hostId, slot]
        )
      ).rows.length
    )
      throw missing(true);
    this.stage(tx, [
      {
        sql: 'DELETE FROM platform_branding_assets WHERE host_id=? AND slot=?',
        params: [hostId, slot],
        expectRows: 1
      }
    ]);
  }
  async record(entry: BrandingAuditEntry, tx?: BrandingTx) {
    if (!tx) throw Error('branding_audit_transaction_required');
    this.stage(tx, [
      {
        sql: `INSERT INTO branding_audit_log(id,tenant_id,actor_user_id,action,resource_type,resource_id,ip_address,user_agent,payload,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
        params: [
          newEntityId(),
          entry.tenantId,
          entry.actorUserId,
          entry.action,
          entry.resourceType,
          entry.resourceId,
          entry.ipAddress,
          entry.userAgent,
          JSON.stringify(entry.payload),
          entry.at.toISOString()
        ]
      }
    ]);
  }
  async resolveHost(hostname: string) {
    const row = (
      await this.database.query(
        `SELECT id FROM platform_login_hosts WHERE hostname=? OR json_extract(record,'$.is_default')=1
      ORDER BY hostname=? DESC LIMIT 1`,
        [normalizeHostname(hostname), normalizeHostname(hostname)]
      )
    ).rows[0];
    if (!row)
      throw new BrandingError(
        'unavailable',
        'branding_host_unavailable',
        'No default login host is configured.'
      );
    return { hostId: String(row.id) };
  }
}

export function brandProfileSeed(hostId: string): SqliteStatement {
  return {
    sql: 'INSERT OR IGNORE INTO platform_branding_profiles(host_id,revision,record) VALUES(?,1,?)',
    params: [hostId, JSON.stringify(defaultProfile())]
  };
}
