/**
 * EC-05b durable sync state on the cloud (PostgreSQL) side. Same record shape
 * and same semantics as `SqliteSyncStateStore`: the desktop and the cloud can
 * each hold a checkpoint for a scope and both obey compare-and-swap, insert-
 * once intents and durable authorization generations.
 *
 * Tables are created by the numbered migration `0274_sync_authority.sql`
 * (see `.local/edge-cloud-agents/A03.md` for the exact DDL). This store never
 * creates schema at runtime: cloud schema changes go through migrations only.
 *
 * SQLite's `coordinate()` becomes an atomic single statement here:
 *   - cursor CAS: `UPDATE … WHERE cursor = expected` / insert-once;
 *   - intent save: `INSERT … ON CONFLICT DO NOTHING`;
 *   - authorization bump: `generation = generation + 1 RETURNING generation`.
 */

import type { Pool, PoolClient } from 'pg';
import { SyncError } from './types.js';
import type {
  SyncCursorRef,
  SyncPendingIntent,
  SyncPendingOutcome,
  SyncPrincipal,
  SyncResourceKind,
  SyncScope,
  SyncStateStore,
  SyncTombstone
} from './types.js';

const text = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value);
const num = (value: unknown): number => Number(value ?? 0);
const time = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString();
  return new Date(text(value)).toISOString();
};

const parseJson = (value: unknown): unknown => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value === '' ? null : (JSON.parse(value) as unknown);
  return value;
};

interface IntentRow {
  request_key: string;
  digest: string;
  resource_kind: string;
  resource_id: string;
  operation: string;
  payload: unknown;
  created_at: Date | string;
  authorization_generation: string | null;
  principal_type?: string | null;
  principal_id?: string | null;
  outcome: string | null;
  result: unknown;
  settled_at: Date | string | null;
}

const intentFromRow = (row: IntentRow): SyncPendingIntent => {
  const settled =
    row.settled_at === null || row.settled_at === undefined
      ? undefined
      : {
          status: row.outcome as SyncPendingOutcome['status'],
          ...(row.result === null || row.result === undefined
            ? {}
            : { result: parseJson(row.result) }),
          settledAt: time(row.settled_at)
        };
  return {
    requestKey: row.request_key,
    digest: row.digest,
    resourceKind: row.resource_kind as SyncResourceKind,
    resourceId: row.resource_id,
    operation: row.operation === 'delete' ? 'delete' : 'upsert',
    payload: parseJson(row.payload),
    createdAt: time(row.created_at),
    ...(row.authorization_generation === null
      ? {}
      : { authorizationGeneration: row.authorization_generation }),
    ...(row.principal_type === null ||
    row.principal_type === undefined ||
    row.principal_id === null ||
    row.principal_id === undefined
      ? {}
      : {
          principal: {
            type: row.principal_type as SyncPrincipal['type'],
            id: row.principal_id
          }
        }),
    ...(settled ? { settled } : {})
  };
};

export class PgSyncStateStore implements SyncStateStore {
  constructor(private readonly pool: Pool) {}

  async readCursor(scope: SyncScope, checkpointId: string): Promise<string | null> {
    const result = await this.pool.query<{ cursor: string }>(
      `SELECT cursor FROM sync_cursors
       WHERE tenant_id=$1 AND principal_type=$2 AND principal_id=$3
         AND resource_kind=$4 AND resource_id=$5 AND checkpoint_id=$6`,
      [
        scope.tenantId,
        scope.principal.type,
        scope.principal.id,
        scope.resourceKind,
        scope.resourceId,
        checkpointId
      ]
    );
    const row = result.rows[0];
    return row ? row.cursor : null;
  }

  async cursorState(
    scope: SyncScope,
    checkpointId: string
  ): Promise<{ cursor: string; updatedAt: Date } | null> {
    const result = await this.pool.query<{ cursor: string; updated_at: Date }>(
      `SELECT cursor, updated_at FROM sync_cursors
       WHERE tenant_id=$1 AND principal_type=$2 AND principal_id=$3
         AND resource_kind=$4 AND resource_id=$5 AND checkpoint_id=$6`,
      [
        scope.tenantId,
        scope.principal.type,
        scope.principal.id,
        scope.resourceKind,
        scope.resourceId,
        checkpointId
      ]
    );
    const row = result.rows[0];
    return row ? { cursor: row.cursor, updatedAt: new Date(row.updated_at) } : null;
  }

  /**
   * Compare-and-swap on the exact opaque string. `expected === null` means the
   * caller believes no cursor exists yet; any existing row is then stale.
   * Both branches are a single atomic statement, so two hosts racing the same
   * checkpoint cannot both observe success.
   */
  async commitCursor(
    scope: SyncScope,
    checkpointId: string,
    expected: string | null,
    next: string,
    now: Date
  ): Promise<'committed' | 'stale'> {
    const key = [
      scope.tenantId,
      scope.principal.type,
      scope.principal.id,
      scope.resourceKind,
      scope.resourceId,
      checkpointId
    ];
    const result =
      expected === null
        ? await this.pool.query(
            `INSERT INTO sync_cursors
              (tenant_id,principal_type,principal_id,resource_kind,resource_id,checkpoint_id,cursor,updated_at)
              VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
              ON CONFLICT (tenant_id,principal_type,principal_id,resource_kind,resource_id,checkpoint_id)
              DO NOTHING`,
            [...key, next, now]
          )
        : await this.pool.query(
            `UPDATE sync_cursors SET cursor=$7, updated_at=$8
              WHERE tenant_id=$1 AND principal_type=$2 AND principal_id=$3
                AND resource_kind=$4 AND resource_id=$5 AND checkpoint_id=$6
                AND cursor=$9`,
            [...key, next, now, expected]
          );
    return (result.rowCount ?? 0) > 0 ? 'committed' : 'stale';
  }

  async deleteCursor(scope: SyncScope, checkpointId: string): Promise<boolean> {
    const result = await this.pool.query(
      `DELETE FROM sync_cursors
       WHERE tenant_id=$1 AND principal_type=$2 AND principal_id=$3
         AND resource_kind=$4 AND resource_id=$5 AND checkpoint_id=$6`,
      [
        scope.tenantId,
        scope.principal.type,
        scope.principal.id,
        scope.resourceKind,
        scope.resourceId,
        checkpointId
      ]
    );
    return (result.rowCount ?? 0) > 0;
  }

  /**
   * The principal's own cursors, bounded — same semantics and same row order
   * as the SQLite twin. The filter is the primary-key prefix, so another
   * principal's cursors are not merely excluded but unreachable.
   */
  async listCursors(
    tenantId: string,
    principal: SyncPrincipal,
    limit: number
  ): Promise<SyncCursorRef[]> {
    const result = await this.pool.query<{
      resource_kind: string;
      resource_id: string;
      checkpoint_id: string;
      updated_at: Date | string;
    }>(
      `SELECT resource_kind, resource_id, checkpoint_id, updated_at FROM sync_cursors
       WHERE tenant_id=$1 AND principal_type=$2 AND principal_id=$3
       ORDER BY resource_kind, resource_id, checkpoint_id LIMIT $4`,
      [tenantId, principal.type, principal.id, Math.max(1, limit)]
    );
    return result.rows.map((row) => ({
      resourceKind: row.resource_kind as SyncResourceKind,
      resourceId: row.resource_id,
      checkpointId: row.checkpoint_id,
      updatedAt: time(row.updated_at)
    }));
  }

  async recordTombstone(tombstone: SyncTombstone): Promise<void> {
    await this.pool.query(
      `INSERT INTO sync_tombstones
        (tenant_id,resource_kind,resource_id,version,deleted_at,expires_at)
        VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (tenant_id,resource_kind,resource_id) DO UPDATE SET
          version=excluded.version,
          deleted_at=excluded.deleted_at,
          expires_at=excluded.expires_at`,
      [
        tombstone.tenantId,
        tombstone.resourceKind,
        tombstone.resourceId,
        tombstone.version,
        new Date(tombstone.deletedAt),
        new Date(tombstone.expiresAt)
      ]
    );
  }

  async listTombstones(
    tenantId: string,
    resourceKind: SyncResourceKind,
    since: string,
    limit: number
  ): Promise<SyncTombstone[]> {
    const result = await this.pool.query<{
      tenant_id: string;
      resource_kind: string;
      resource_id: string;
      version: string;
      deleted_at: Date;
      expires_at: Date;
    }>(
      `SELECT tenant_id, resource_kind, resource_id, version, deleted_at, expires_at
       FROM sync_tombstones
       WHERE tenant_id=$1 AND resource_kind=$2 AND deleted_at>=$3
       ORDER BY deleted_at, resource_id LIMIT $4`,
      [tenantId, resourceKind, new Date(since), Math.max(1, limit)]
    );
    return result.rows.map((row) => ({
      tenantId: row.tenant_id,
      resourceKind: row.resource_kind as SyncResourceKind,
      resourceId: row.resource_id,
      version: row.version,
      deletedAt: time(row.deleted_at),
      expiresAt: time(row.expires_at)
    }));
  }

  async sweepTombstones(before: Date): Promise<number> {
    const result = await this.pool.query('DELETE FROM sync_tombstones WHERE expires_at<$1', [
      before
    ]);
    return result.rowCount ?? 0;
  }

  async findIntent(tenantId: string, requestKey: string): Promise<SyncPendingIntent | null> {
    const result = await this.pool.query<IntentRow>(
      'SELECT * FROM sync_pending_ops WHERE tenant_id=$1 AND request_key=$2',
      [tenantId, requestKey]
    );
    const row = result.rows[0];
    return row ? intentFromRow(row) : null;
  }

  /**
   * Insert-once. A different digest under the same key is never overwritten;
   * the CALLER re-reads and enforces digest equality (S03).
   */
  async saveIntent(tenantId: string, intent: SyncPendingIntent): Promise<'saved' | 'conflict'> {
    const result = await this.pool.query(
      `INSERT INTO sync_pending_ops
        (tenant_id,request_key,digest,resource_kind,resource_id,operation,payload,created_at,authorization_generation,principal_type,principal_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (tenant_id,request_key) DO NOTHING`,
      [
        tenantId,
        intent.requestKey,
        intent.digest,
        intent.resourceKind,
        intent.resourceId,
        intent.operation,
        JSON.stringify(intent.payload ?? null),
        new Date(intent.createdAt),
        intent.authorizationGeneration ?? null,
        intent.principal?.type ?? null,
        intent.principal?.id ?? null
      ]
    );
    return (result.rowCount ?? 0) > 0 ? 'saved' : 'conflict';
  }

  /** Settling is idempotent: an already-settled intent keeps its first fact. */
  async settleIntent(
    tenantId: string,
    requestKey: string,
    outcome: SyncPendingOutcome,
    principal?: SyncPrincipal
  ): Promise<SyncPendingIntent | null> {
    const existing = await this.findIntent(tenantId, requestKey);
    if (existing && principal) {
      // Never settle a row whose attribution is absent or someone else's:
      // during a claim that would drop the survivor's queued write.
      if (
        !existing.principal ||
        existing.principal.type !== principal.type ||
        existing.principal.id !== principal.id
      )
        throw new SyncError(
          'sync_intent_principal_mismatch',
          403,
          'Intent was not queued by the principal settling it'
        );
    }
    await this.pool.query(
      `UPDATE sync_pending_ops SET outcome=$3, result=$4, settled_at=$5
        WHERE tenant_id=$1 AND request_key=$2 AND settled_at IS NULL`,
      [
        tenantId,
        requestKey,
        outcome.status,
        outcome.result === undefined ? null : JSON.stringify(outcome.result),
        new Date(outcome.settledAt)
      ]
    );
    return this.findIntent(tenantId, requestKey);
  }

  async listOpenIntents(
    tenantId: string,
    limit: number,
    principal?: SyncPrincipal
  ): Promise<SyncPendingIntent[]> {
    const bounded = Math.max(1, limit);
    const result = principal
      ? await this.pool.query<IntentRow>(
          `SELECT * FROM sync_pending_ops
           WHERE tenant_id=$1 AND settled_at IS NULL AND principal_type=$3 AND principal_id=$4
           ORDER BY created_at, request_key LIMIT $2`,
          [tenantId, bounded, principal.type, principal.id]
        )
      : await this.pool.query<IntentRow>(
          `SELECT * FROM sync_pending_ops
           WHERE tenant_id=$1 AND settled_at IS NULL
           ORDER BY created_at, request_key LIMIT $2`,
          [tenantId, bounded]
        );
    return result.rows.map(intentFromRow);
  }

  async authorizationGeneration(tenantId: string): Promise<string> {
    const result = await this.pool.query<{ generation: string | number }>(
      'SELECT generation FROM sync_authorizations WHERE tenant_id=$1',
      [tenantId]
    );
    const row = result.rows[0];
    return String(row ? num(row.generation) : 0);
  }

  /** One statement: the bump is atomic under concurrent revocations. */
  async bumpAuthorization(
    tenantId: string,
    now: Date,
    executor: Pool | PoolClient = this.pool
  ): Promise<string> {
    const result = await executor.query<{ generation: string | number }>(
      `INSERT INTO sync_authorizations (tenant_id,generation,updated_at)
        VALUES ($1,1,$2)
        ON CONFLICT (tenant_id) DO UPDATE SET
          generation=sync_authorizations.generation + 1,
          updated_at=excluded.updated_at
        RETURNING generation`,
      [tenantId, now]
    );
    const row = result.rows[0];
    return String(row ? num(row.generation) : 1);
  }
}
