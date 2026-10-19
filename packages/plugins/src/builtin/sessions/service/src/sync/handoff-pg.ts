/**
 * Durable handoff records (EC-05c) on the cloud's PostgreSQL authority.
 *
 * Same record shape as `SqliteHandoffStore`: a restored or inspected host can
 * prove which node is authoritative from either side. CAS on `revision` is a
 * single conditional UPDATE; the store owns the revision bump so a caller can
 * never fork the chain.
 *
 * Schema comes from `0274_sync_authority.sql`; this store creates nothing at
 * runtime (cloud schema changes go through numbered migrations).
 */

import type { Pool } from 'pg';
import type { HandoffRecord, HandoffStore } from './handoff.js';
import type { SyncResourceKind } from './types.js';

const parse = (value: string): HandoffRecord => JSON.parse(value) as HandoffRecord;

interface RecordRow {
  record: string | HandoffRecord;
}

const recordOf = (row: RecordRow): HandoffRecord =>
  typeof row.record === 'string' ? parse(row.record) : row.record;

export class PgHandoffStore implements HandoffStore {
  constructor(private readonly pool: Pool) {}

  async create(record: HandoffRecord): Promise<'created' | 'exists'> {
    const result = await this.pool.query(
      `INSERT INTO sync_handoffs
        (transfer_id,tenant_id,resource_kind,resource_id,source_node,target_node,
         phase,revision,superseded_by,record,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (transfer_id) DO NOTHING`,
      [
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
        new Date(record.createdAt),
        new Date(record.updatedAt)
      ]
    );
    return (result.rowCount ?? 0) > 0 ? 'created' : 'exists';
  }

  async read(transferId: string): Promise<HandoffRecord | null> {
    const result = await this.pool.query<RecordRow>(
      'SELECT record FROM sync_handoffs WHERE transfer_id=$1',
      [transferId]
    );
    const row = result.rows[0];
    return row ? recordOf(row) : null;
  }

  async update(
    transferId: string,
    expectedRevision: number,
    mutate: (record: HandoffRecord) => HandoffRecord
  ): Promise<HandoffRecord | null> {
    const current = await this.read(transferId);
    if (!current || current.revision !== expectedRevision) return null;
    // The store owns the revision bump so a caller cannot fork the chain.
    const next: HandoffRecord = { ...mutate(current), revision: expectedRevision + 1 };
    const result = await this.pool.query(
      `UPDATE sync_handoffs SET
        phase=$2, revision=$3, superseded_by=$4, record=$5, updated_at=$6
        WHERE transfer_id=$1 AND revision=$7`,
      [
        transferId,
        next.phase,
        next.revision,
        next.supersededBy,
        JSON.stringify(next),
        new Date(next.updatedAt),
        expectedRevision
      ]
    );
    return (result.rowCount ?? 0) > 0 ? next : null;
  }

  async listByResource(
    tenantId: string,
    resourceKind: SyncResourceKind,
    resourceId: string
  ): Promise<HandoffRecord[]> {
    const result = await this.pool.query<RecordRow>(
      `SELECT record FROM sync_handoffs
       WHERE tenant_id=$1 AND resource_kind=$2 AND resource_id=$3
       ORDER BY created_at, transfer_id`,
      [tenantId, resourceKind, resourceId]
    );
    return result.rows.map(recordOf);
  }
}
