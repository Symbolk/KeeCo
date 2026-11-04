import { PgSyncStateStore } from './pg.js';
import { pgExecutor, pgTransaction } from '@keeco/storage';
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

import type { Pool, PoolClient } from 'pg';
import type { HandoffRecord } from './handoff.js';
import type { SyncResourceKind } from './types.js';
import type {
  HandoffLocalOwner,
  HandoffResourceOwner,
  OwnedHandoffStore
} from './handoff-owner.js';

const parse = (value: string): HandoffRecord => JSON.parse(value) as HandoffRecord;

interface RecordRow {
  record: string | HandoffRecord;
}

const recordOf = (row: RecordRow): HandoffRecord =>
  typeof row.record === 'string' ? parse(row.record) : row.record;

export class PgHandoffStore implements OwnedHandoffStore {
  constructor(private readonly pool: Pool) {}
  private resourceOwner: HandoffResourceOwner | undefined;
  private readonly resourceOwners = new Map<SyncResourceKind, HandoffResourceOwner>();
  bindResourceOwner(owner: HandoffResourceOwner, kind?: SyncResourceKind): void {
    if (kind) {
      if (this.resourceOwners.has(kind)) throw new Error('handoff_resource_owner_already_bound');
      this.resourceOwners.set(kind, owner);
    } else {
      if (this.resourceOwner) throw new Error('handoff_resource_owner_already_bound');
      this.resourceOwner = owner;
    }
  }
  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    return pgTransaction(this.pool, work);
  }

  private async bindOwner(client: PoolClient, owner: HandoffLocalOwner): Promise<void> {
    if (!owner.accountId) throw new Error('handoff_account_required');
    const result = await client.query(
      `INSERT INTO sync_handoff_local_owners
      (transfer_id,tenant_id,user_id,account_id,pairing_id,grant_id,role) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(transfer_id) DO UPDATE SET transfer_id=excluded.transfer_id WHERE
      sync_handoff_local_owners.tenant_id=excluded.tenant_id AND sync_handoff_local_owners.user_id=excluded.user_id
      AND sync_handoff_local_owners.account_id=excluded.account_id AND sync_handoff_local_owners.pairing_id=excluded.pairing_id
      AND sync_handoff_local_owners.grant_id=excluded.grant_id AND sync_handoff_local_owners.role=excluded.role
      RETURNING transfer_id`,
      [
        owner.transferId,
        owner.tenantId,
        owner.userId,
        owner.accountId,
        owner.pairingId,
        owner.grantId,
        owner.role
      ]
    );
    if (result.rowCount !== 1) throw new Error('handoff_owner_conflict');
  }
  async bindLocalOwner(owner: HandoffLocalOwner): Promise<void> {
    await this.transaction((client) => this.bindOwner(client, owner));
  }
  async localOwner(transferId: string): Promise<HandoffLocalOwner | null> {
    const row = (
      await pgExecutor(this.pool).query(
        `SELECT transfer_id AS "transferId", tenant_id AS "tenantId",
      user_id AS "userId", account_id AS "accountId", pairing_id AS "pairingId", grant_id AS "grantId", role
      FROM sync_handoff_local_owners WHERE transfer_id=$1`,
        [transferId]
      )
    ).rows[0];
    return row ?? null;
  }
  async localResource(
    tenantId: string,
    userId: string,
    kind: SyncResourceKind,
    id: string
  ): Promise<{ record: HandoffRecord; owner: HandoffLocalOwner }[]> {
    const rows = (
      await pgExecutor(this.pool).query(
        `SELECT h.record, o.transfer_id AS "transferId", o.tenant_id AS "tenantId",
      o.user_id AS "userId", o.account_id AS "accountId", o.pairing_id AS "pairingId", o.grant_id AS "grantId", o.role
      FROM sync_handoffs h JOIN sync_handoff_local_owners o ON o.transfer_id=h.transfer_id
      WHERE o.tenant_id=$1 AND o.user_id=$2 AND h.resource_kind=$3 AND h.resource_id=$4 ORDER BY h.created_at,h.transfer_id`,
        [tenantId, userId, kind, id]
      )
    ).rows;
    return rows.map(({ record, ...owner }) => ({
      record: typeof record === 'string' ? parse(record) : record,
      owner
    }));
  }

  async create(record: HandoffRecord, owner?: HandoffLocalOwner): Promise<'created' | 'exists'> {
    return this.transaction(async (client) => {
      if (owner && owner.transferId !== record.transferId)
        throw new Error('handoff_owner_conflict');
      const result = await client.query(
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
      if (owner) await this.bindOwner(client, owner);
      return (result.rowCount ?? 0) > 0 ? 'created' : 'exists';
    });
  }

  async read(transferId: string): Promise<HandoffRecord | null> {
    const result = await pgExecutor(this.pool).query<RecordRow>(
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
    const observed = await this.read(transferId);
    if (!observed || observed.revision !== expectedRevision) return null;
    const owner = this.resourceOwners.get(observed.resourceKind) ?? this.resourceOwner;
    const commit = () =>
      this.transaction(async (client) => {
        const row = (
          await client.query<RecordRow>(
            'SELECT record FROM sync_handoffs WHERE transfer_id=$1 FOR UPDATE',
            [transferId]
          )
        ).rows[0];
        if (!row) return null;
        const current = recordOf(row);
        if (current.revision !== expectedRevision) return null;
        const next = { ...mutate(current), revision: expectedRevision + 1 };
        const activation =
          next.phase === 'target-active' && current.phase !== 'target-active'
            ? ((await owner?.activation(next)) ?? [])
            : [];
        await client.query(
          `UPDATE sync_handoffs SET phase=$2,revision=$3,superseded_by=$4,record=$5,updated_at=$6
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
        for (const statement of activation) {
          if (statement.script) throw new Error('handoff_activation_script_denied');
          const result = await client.query(statement.sql, [...(statement.params ?? [])]);
          if (statement.expectRows !== undefined && result.rowCount !== statement.expectRows)
            throw new Error('handoff_activation_conflict');
        }
        if (owner && next.phase === 'target-active' && current.phase !== 'target-active') {
          const local = await this.localOwner(transferId);
          if (local?.role === 'target')
            await new PgSyncStateStore(this.pool).bumpAuthorization(
              local.tenantId,
              new Date(),
              client
            );
        }
        return next;
      });
    return owner ? owner.coordinate(observed, commit) : commit();
  }

  async listByResource(
    tenantId: string,
    resourceKind: SyncResourceKind,
    resourceId: string
  ): Promise<HandoffRecord[]> {
    const result = await pgExecutor(this.pool).query<RecordRow>(
      `SELECT record FROM sync_handoffs
       WHERE tenant_id=$1 AND resource_kind=$2 AND resource_id=$3
       ORDER BY created_at, transfer_id`,
      [tenantId, resourceKind, resourceId]
    );
    return result.rows.map(recordOf);
  }
}
