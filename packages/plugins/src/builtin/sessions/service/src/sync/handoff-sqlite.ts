import { SqliteSyncStateStore } from './sqlite.js';
/**
 * Durable handoff records (EC-05c) on the desktop's SQLite owner. The table
 * belongs to the resource domain that owns the authority chain, not to the
 * transport: cloud PG and desktop SQLite carry the same record shape so a
 * restored or inspected host can prove which node is authoritative.
 *
 * Migration domain `sync-handoffs` is separate from `sync` so either side can
 * evolve without rewriting an already-applied checksum.
 */

import type { SessionSqlStatement, SessionSqliteDatabase } from '../sqlite.js';
import type { HandoffRecord } from './handoff.js';
import type { SyncResourceKind } from './types.js';

const text = (value: string | number | null | Uint8Array | undefined): string =>
  String(value ?? '');

import type { HandoffLocalOwner, HandoffResourceOwner, OwnedHandoffStore } from './handoff-owner.js';
export type { HandoffLocalOwner, HandoffResourceOwner as SqliteHandoffResourceOwner } from './handoff-owner.js';
export class SqliteHandoffStore implements OwnedHandoffStore {
  private resourceOwner: HandoffResourceOwner | undefined;
  private readonly resourceOwners = new Map<SyncResourceKind, HandoffResourceOwner>();
  bindResourceOwner(owner: HandoffResourceOwner, kind?: SyncResourceKind): void {
    if (kind) {
      if (this.resourceOwners.has(kind)) throw new Error('handoff_resource_owner_already_bound');
      this.resourceOwners.set(kind, owner);
      return;
    }
    if (this.resourceOwner) throw new Error('handoff_resource_owner_already_bound');
    this.resourceOwner = owner;
  }
  constructor(private readonly database: SessionSqliteDatabase) {}

  async initialize(): Promise<void> {
    await new SqliteSyncStateStore(this.database).initialize();
    const statements: SessionSqlStatement[] = [
      {
        sql: `CREATE TABLE IF NOT EXISTS sync_handoffs (
          transfer_id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          resource_kind TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          source_node TEXT NOT NULL,
          target_node TEXT NOT NULL,
          phase TEXT NOT NULL,
          revision INTEGER NOT NULL,
          superseded_by TEXT,
          record TEXT NOT NULL CHECK (json_valid(record)),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )`
      },
      {
        sql: 'CREATE INDEX IF NOT EXISTS sync_handoffs_resource_idx ON sync_handoffs(tenant_id,resource_kind,resource_id,created_at)'
      }
    ];
    await this.database.migrate('sync-handoffs', 1, statements);
    await this.database.migrate('sync-handoff-single-authority', 1, [
      {
        sql: "CREATE UNIQUE INDEX sync_handoffs_one_live ON sync_handoffs(tenant_id,resource_kind,resource_id) WHERE phase NOT IN ('completed','aborted') AND superseded_by IS NULL"
      }
    ]);
    await this.database.migrate('sync-handoff-local-owners', 1, [
      {
        sql: `CREATE TABLE sync_handoff_local_owners(
      transfer_id TEXT PRIMARY KEY REFERENCES sync_handoffs(transfer_id), tenant_id TEXT NOT NULL,
      user_id TEXT NOT NULL, account_id TEXT NOT NULL, pairing_id TEXT NOT NULL, grant_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('source','target')))`
      }
    ]);
  }

  /** Local actor binding is supplied by the verified host, never copied from the source identity. */
  async bindLocalOwner(owner: HandoffLocalOwner): Promise<void> {
    await this.database.transaction([
      {
        sql: `INSERT INTO sync_handoff_local_owners
      (transfer_id,tenant_id,user_id,account_id,pairing_id,grant_id,role) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(transfer_id) DO UPDATE SET transfer_id=excluded.transfer_id WHERE
      tenant_id=excluded.tenant_id AND user_id=excluded.user_id AND account_id=excluded.account_id
      AND pairing_id=excluded.pairing_id AND grant_id=excluded.grant_id AND role=excluded.role RETURNING transfer_id`,
        params: [
          owner.transferId,
          owner.tenantId,
          owner.userId,
          owner.accountId,
          owner.pairingId,
          owner.grantId,
          owner.role
        ],
        expectRows: 1
      }
    ]);
  }
  async localOwner(transferId: string): Promise<HandoffLocalOwner | null> {
    const row = (
      await this.database.query('SELECT * FROM sync_handoff_local_owners WHERE transfer_id=?', [
        transferId
      ])
    ).rows[0];
    return row
      ? {
          transferId,
          tenantId: text(row.tenant_id),
          userId: text(row.user_id),
          accountId: text(row.account_id),
          pairingId: text(row.pairing_id),
          grantId: text(row.grant_id),
          role: text(row.role) as 'source' | 'target'
        }
      : null;
  }
  async localResource(
    tenantId: string,
    userId: string,
    kind: SyncResourceKind,
    id: string
  ): Promise<{ record: HandoffRecord; owner: HandoffLocalOwner }[]> {
    const rows = (
      await this.database.query(
        `SELECT h.transfer_id FROM sync_handoffs h JOIN sync_handoff_local_owners o ON o.transfer_id=h.transfer_id
      WHERE o.tenant_id=? AND o.user_id=? AND h.resource_kind=? AND h.resource_id=? ORDER BY h.created_at,h.transfer_id`,
        [tenantId, userId, kind, id]
      )
    ).rows;
    return Promise.all(
      rows.map(async (r) => ({
        record: (await this.read(text(r.transfer_id)))!,
        owner: (await this.localOwner(text(r.transfer_id)))!
      }))
    );
  }

  async create(record: HandoffRecord, owner?: HandoffLocalOwner): Promise<'created' | 'exists'> {
    const result = await this.database.transaction([
      {
        sql: `INSERT INTO sync_handoffs
          (transfer_id,tenant_id,resource_kind,resource_id,source_node,target_node,
           phase,revision,superseded_by,record,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(transfer_id) DO NOTHING`,
        params: [
          record.transferId,
          record.tenantId,
          record.resourceKind,
          record.resourceId,
          record.source.nodeId,
          record.target.nodeId,
          record.phase,
          record.revision,
          record.supersededBy,
          JSON.stringify(record),
          Date.parse(record.createdAt),
          Date.parse(record.updatedAt)
        ]
      },
      ...(owner
        ? [
            {
              sql: `INSERT INTO sync_handoff_local_owners(transfer_id,tenant_id,user_id,account_id,pairing_id,grant_id,role)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(transfer_id) DO NOTHING`,
              params: [
                record.transferId,
                owner.tenantId,
                owner.userId,
                owner.accountId,
                owner.pairingId,
                owner.grantId,
                owner.role
              ]
            }
          ]
        : [])
    ]);
    return (result[0]?.changes ?? 0) > 0 ? 'created' : 'exists';
  }

  async read(transferId: string): Promise<HandoffRecord | null> {
    const result = await this.database.query(
      'SELECT record FROM sync_handoffs WHERE transfer_id=?',
      [transferId]
    );
    const row = result.rows[0];
    return row ? parse(text(row['record'])) : null;
  }

  async update(
    transferId: string,
    expectedRevision: number,
    mutate: (record: HandoffRecord) => HandoffRecord
  ): Promise<HandoffRecord | null> {
    return this.database.coordinate(`sync-handoff:${transferId}`, async () => {
      const current = await this.read(transferId);
      if (!current || current.revision !== expectedRevision) return null;
      const resourceOwner = this.resourceOwners.get(current.resourceKind) ?? this.resourceOwner;
      const commit = async () => {
        // The store owns the revision bump so a caller cannot fork the chain.
        const next: HandoffRecord = { ...mutate(current), revision: expectedRevision + 1 };
        const activation =
          next.phase === 'target-active' && current.phase !== 'target-active'
            ? ((await resourceOwner?.activation(next)) ?? [])
            : [];
        const local = next.phase === 'target-active' && current.phase !== 'target-active'
          ? await this.localOwner(transferId) : null;
        const result = await this.database.transaction([
          {
            sql: `UPDATE sync_handoffs SET
            phase=?, revision=?, superseded_by=?, record=?, updated_at=?
            WHERE transfer_id=? AND revision=?`,
            params: [
              next.phase,
              next.revision,
              next.supersededBy,
              JSON.stringify(next),
              Date.parse(next.updatedAt),
              transferId,
              expectedRevision
            ],
            expectRows: 1
          },
          ...activation,
          ...(local?.role === 'target' ? [SqliteSyncStateStore.advanceAuthorization(local.tenantId,new Date())] : [])
        ]);
        return (result[0]?.changes ?? 0) > 0 ? next : null;
      };
      return resourceOwner ? resourceOwner.coordinate(current, commit) : commit();
    });
  }

  async listByResource(
    tenantId: string,
    resourceKind: SyncResourceKind,
    resourceId: string
  ): Promise<HandoffRecord[]> {
    const result = await this.database.query(
      `SELECT record FROM sync_handoffs
       WHERE tenant_id=? AND resource_kind=? AND resource_id=?
       ORDER BY created_at, transfer_id`,
      [tenantId, resourceKind, resourceId]
    );
    return result.rows.map((row) => parse(text(row['record'])));
  }
}

const parse = (value: string): HandoffRecord => JSON.parse(value) as HandoffRecord;
