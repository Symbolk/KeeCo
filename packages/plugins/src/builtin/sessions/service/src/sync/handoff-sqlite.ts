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
import type { HandoffRecord, HandoffStore } from './handoff.js';
import type { SyncResourceKind } from './types.js';

const text = (value: string | number | null | Uint8Array | undefined): string =>
  String(value ?? '');

export class SqliteHandoffStore implements HandoffStore {
  constructor(private readonly database: SessionSqliteDatabase) {}

  async initialize(): Promise<void> {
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
  }

  async create(record: HandoffRecord): Promise<'created' | 'exists'> {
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
      }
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
      // The store owns the revision bump so a caller cannot fork the chain.
      const next: HandoffRecord = { ...mutate(current), revision: expectedRevision + 1 };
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
          ]
        }
      ]);
      return (result[0]?.changes ?? 0) > 0 ? next : null;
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
