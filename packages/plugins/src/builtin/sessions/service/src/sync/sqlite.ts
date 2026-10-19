/**
 * EC-05b durable sync state over the desktop's single SQLite owner.
 *
 * Three facts live here and nowhere else:
 *   - cursors (CAS-committed, opaque, never interpreted by the store);
 *   - tombstones (deletion is a fact, not a cache clear);
 *   - offline intents (same requestKey + same digest replays one fact).
 *
 * Authorization generations are per tenant and bump whenever a grant or
 * revocation lands; every cursor minted under the old generation then fails
 * its binding check and the engine rebuilds explicitly (S05/S15).
 */

import type { SessionSqlStatement, SessionSqliteDatabase, SessionSqlValue } from '../sqlite.js';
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

type Row = Record<string, SessionSqlValue>;

const text = (value: SessionSqlValue | undefined): string => String(value ?? '');
const num = (value: SessionSqlValue | undefined): number => Number(value ?? 0);
const time = (value: SessionSqlValue | undefined): string => {
  if (value == null) throw new Error('Missing sync timestamp');
  return new Date(num(value)).toISOString();
};

const parseJson = (value: SessionSqlValue | undefined): unknown => {
  if (typeof value !== 'string' || value === '') return null;
  return JSON.parse(value) as unknown;
};

const intentFromRow = (row: Row): SyncPendingIntent => {
  const settledAt = row['settled_at'];
  const outcome =
    settledAt === null || settledAt === undefined
      ? undefined
      : {
          status: text(row['outcome']) as SyncPendingOutcome['status'],
          ...(row['result'] === null || row['result'] === undefined
            ? {}
            : { result: parseJson(row['result']) }),
          settledAt: time(settledAt)
        };
  return {
    requestKey: text(row['request_key']),
    digest: text(row['digest']),
    resourceKind: text(row['resource_kind']) as SyncResourceKind,
    resourceId: text(row['resource_id']),
    operation: text(row['operation']) === 'delete' ? 'delete' : 'upsert',
    payload: parseJson(row['payload']),
    createdAt: time(row['created_at']),
    ...(row['authorization_generation'] === null || row['authorization_generation'] === undefined
      ? {}
      : { authorizationGeneration: text(row['authorization_generation']) }),
    ...(row['principal_type'] === null ||
    row['principal_type'] === undefined ||
    row['principal_id'] === null ||
    row['principal_id'] === undefined
      ? {}
      : {
          principal: {
            type: text(row['principal_type']) as SyncPrincipal['type'],
            id: text(row['principal_id'])
          }
        }),
    ...(outcome ? { settled: outcome } : {})
  };
};

export class SqliteSyncStateStore implements SyncStateStore {
  constructor(private readonly database: SessionSqliteDatabase) {}

  async initialize(): Promise<void> {
    // Restart-safe domain migrations: the owner records each applied step and
    // the driver REFUSES a `migrate()` whose version is behind the recorded
    // one (`sqlite_domain_schema_newer_than_runtime`), so a boot with v2 on
    // disk must skip v1 instead of re-issuing it (v2's ALTERs are not
    // re-runnable). The step AT the recorded version is still handed to the
    // driver: equal is its checksum-verifying no-op — no SQL runs, but an
    // applied statement edited in place fails loudly. Canonical pattern:
    // `fair-scheduler.ts` read-then-gate.
    const recorded = await this.database.query(
      'SELECT version FROM keeco_schema_versions WHERE domain=?',
      ['sync']
    );
    const version = Number(recorded.rows[0]?.['version'] ?? 0);
    const statements: SessionSqlStatement[] = [
      {
        sql: `CREATE TABLE IF NOT EXISTS sync_cursors (
          tenant_id TEXT NOT NULL,
          principal_type TEXT NOT NULL,
          principal_id TEXT NOT NULL,
          resource_kind TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          checkpoint_id TEXT NOT NULL,
          cursor TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (tenant_id, principal_type, principal_id, resource_kind, resource_id, checkpoint_id)
        )`
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS sync_tombstones (
          tenant_id TEXT NOT NULL,
          resource_kind TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          version TEXT NOT NULL,
          deleted_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          PRIMARY KEY (tenant_id, resource_kind, resource_id)
        )`
      },
      {
        sql: 'CREATE INDEX IF NOT EXISTS sync_tombstones_expiry_idx ON sync_tombstones(tenant_id, resource_kind, expires_at)'
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS sync_pending_ops (
          tenant_id TEXT NOT NULL,
          request_key TEXT NOT NULL,
          digest TEXT NOT NULL,
          resource_kind TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          operation TEXT NOT NULL CHECK (operation IN ('upsert','delete')),
          payload TEXT NOT NULL CHECK (json_valid(payload)),
          created_at INTEGER NOT NULL,
          authorization_generation TEXT,
          outcome TEXT CHECK (outcome IS NULL OR outcome IN ('applied','rejected','superseded')),
          result TEXT,
          settled_at INTEGER,
          PRIMARY KEY (tenant_id, request_key)
        )`
      },
      {
        sql: 'CREATE INDEX IF NOT EXISTS sync_pending_open_idx ON sync_pending_ops(tenant_id, settled_at, created_at)'
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS sync_authorizations (
          tenant_id TEXT PRIMARY KEY,
          generation INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        )`
      }
    ];
    if (version <= 1) await this.database.migrate('sync', 1, statements);
    // v2: intent attribution. A claim supersedes only the source principal's
    // queued writes; tenant-wide supersede would drop the survivor's too.
    // Nullable — rows queued before attribution stay unattributed and are
    // refused by a principal-bound supersede rather than guessed.
    if (version <= 2)
      await this.database.migrate('sync', 2, [
        { sql: 'ALTER TABLE sync_pending_ops ADD COLUMN principal_type TEXT' },
        { sql: 'ALTER TABLE sync_pending_ops ADD COLUMN principal_id TEXT' }
      ]);
  }

  private cursorKey(scope: SyncScope, checkpointId: string): string {
    const { tenantId, principal, resourceKind, resourceId } = scope;
    return `sync-cursor:${tenantId}:${principal.type}:${principal.id}:${resourceKind}:${resourceId}:${checkpointId}`;
  }

  async readCursor(scope: SyncScope, checkpointId: string): Promise<string | null> {
    const result = await this.database.query(
      `SELECT cursor FROM sync_cursors
       WHERE tenant_id=? AND principal_type=? AND principal_id=?
         AND resource_kind=? AND resource_id=? AND checkpoint_id=?`,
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
    return row ? text(row['cursor']) : null;
  }

  async cursorState(
    scope: SyncScope,
    checkpointId: string
  ): Promise<{ cursor: string; updatedAt: Date } | null> {
    const result = await this.database.query(
      `SELECT cursor, updated_at FROM sync_cursors
       WHERE tenant_id=? AND principal_type=? AND principal_id=?
         AND resource_kind=? AND resource_id=? AND checkpoint_id=?`,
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
    return row
      ? { cursor: text(row['cursor']), updatedAt: new Date(num(row['updated_at'])) }
      : null;
  }

  /**
   * Compare-and-swap on the exact opaque string. `expected === null` means the
   * caller believes no cursor exists yet; any row at all is then stale.
   */
  async commitCursor(
    scope: SyncScope,
    checkpointId: string,
    expected: string | null,
    next: string,
    now: Date
  ): Promise<'committed' | 'stale'> {
    return this.database.coordinate(this.cursorKey(scope, checkpointId), async () => {
      const current = await this.readCursor(scope, checkpointId);
      if (current !== expected) return 'stale';
      const params: SessionSqlValue[] = [
        scope.tenantId,
        scope.principal.type,
        scope.principal.id,
        scope.resourceKind,
        scope.resourceId,
        checkpointId,
        next,
        now.getTime()
      ];
      await this.database.transaction([
        current === null
          ? {
              sql: `INSERT INTO sync_cursors
                (tenant_id,principal_type,principal_id,resource_kind,resource_id,checkpoint_id,cursor,updated_at)
                VALUES (?,?,?,?,?,?,?,?)`,
              params
            }
          : {
              sql: `UPDATE sync_cursors SET cursor=?, updated_at=?
                WHERE tenant_id=? AND principal_type=? AND principal_id=?
                  AND resource_kind=? AND resource_id=? AND checkpoint_id=?`,
              params: [
                next,
                now.getTime(),
                scope.tenantId,
                scope.principal.type,
                scope.principal.id,
                scope.resourceKind,
                scope.resourceId,
                checkpointId
              ]
            }
      ]);
      return 'committed';
    });
  }

  async deleteCursor(scope: SyncScope, checkpointId: string): Promise<boolean> {
    return this.database.coordinate(this.cursorKey(scope, checkpointId), async () => {
      const result = await this.database.transaction([
        {
          sql: `DELETE FROM sync_cursors
            WHERE tenant_id=? AND principal_type=? AND principal_id=?
              AND resource_kind=? AND resource_id=? AND checkpoint_id=?`,
          params: [
            scope.tenantId,
            scope.principal.type,
            scope.principal.id,
            scope.resourceKind,
            scope.resourceId,
            checkpointId
          ]
        }
      ]);
      return (result[0]?.changes ?? 0) > 0;
    });
  }

  /**
   * The principal's own cursors, bounded. Rows are physically keyed by
   * (tenant, principal, kind, resource, checkpoint), so the filter is the
   * primary key prefix and the order rides the same columns — no scan over
   * another principal's cursors is even expressible here.
   */
  async listCursors(
    tenantId: string,
    principal: SyncPrincipal,
    limit: number
  ): Promise<SyncCursorRef[]> {
    const result = await this.database.query(
      `SELECT resource_kind, resource_id, checkpoint_id, updated_at FROM sync_cursors
       WHERE tenant_id=? AND principal_type=? AND principal_id=?
       ORDER BY resource_kind, resource_id, checkpoint_id LIMIT ?`,
      [tenantId, principal.type, principal.id, Math.max(1, limit)]
    );
    return result.rows.map((row) => ({
      resourceKind: text(row['resource_kind']) as SyncResourceKind,
      resourceId: text(row['resource_id']),
      checkpointId: text(row['checkpoint_id']),
      updatedAt: time(row['updated_at'])
    }));
  }

  async recordTombstone(tombstone: SyncTombstone): Promise<void> {
    await this.database.transaction([
      {
        sql: `INSERT INTO sync_tombstones
          (tenant_id,resource_kind,resource_id,version,deleted_at,expires_at)
          VALUES (?,?,?,?,?,?)
          ON CONFLICT(tenant_id,resource_kind,resource_id) DO UPDATE SET
            version=excluded.version, deleted_at=excluded.deleted_at,
            expires_at=excluded.expires_at`,
        params: [
          tombstone.tenantId,
          tombstone.resourceKind,
          tombstone.resourceId,
          tombstone.version,
          Date.parse(tombstone.deletedAt),
          Date.parse(tombstone.expiresAt)
        ]
      }
    ]);
  }

  async listTombstones(
    tenantId: string,
    resourceKind: SyncResourceKind,
    since: string,
    limit: number
  ): Promise<SyncTombstone[]> {
    const result = await this.database.query(
      `SELECT * FROM sync_tombstones
       WHERE tenant_id=? AND resource_kind=? AND deleted_at>=?
       ORDER BY deleted_at, resource_id LIMIT ?`,
      [tenantId, resourceKind, Date.parse(since), Math.max(1, limit)]
    );
    return result.rows.map((row) => ({
      tenantId: text(row['tenant_id']),
      resourceKind: text(row['resource_kind']) as SyncResourceKind,
      resourceId: text(row['resource_id']),
      version: text(row['version']),
      deletedAt: time(row['deleted_at']!),
      expiresAt: time(row['expires_at']!)
    }));
  }

  async sweepTombstones(before: Date): Promise<number> {
    const result = await this.database.transaction([
      {
        sql: 'DELETE FROM sync_tombstones WHERE expires_at<?',
        params: [before.getTime()]
      }
    ]);
    return result[0]?.changes ?? 0;
  }

  async findIntent(tenantId: string, requestKey: string): Promise<SyncPendingIntent | null> {
    const result = await this.database.query(
      'SELECT * FROM sync_pending_ops WHERE tenant_id=? AND request_key=?',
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
    const result = await this.database.transaction([
      {
        sql: `INSERT INTO sync_pending_ops
          (tenant_id,request_key,digest,resource_kind,resource_id,operation,payload,created_at,authorization_generation,principal_type,principal_id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(tenant_id,request_key) DO NOTHING`,
        params: [
          tenantId,
          intent.requestKey,
          intent.digest,
          intent.resourceKind,
          intent.resourceId,
          intent.operation,
          JSON.stringify(intent.payload ?? null),
          Date.parse(intent.createdAt),
          intent.authorizationGeneration ?? null,
          intent.principal?.type ?? null,
          intent.principal?.id ?? null
        ]
      }
    ]);
    return (result[0]?.changes ?? 0) > 0 ? 'saved' : 'conflict';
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
    await this.database.transaction([
      {
        sql: `UPDATE sync_pending_ops SET outcome=?, result=?, settled_at=?
          WHERE tenant_id=? AND request_key=? AND settled_at IS NULL`,
        params: [
          outcome.status,
          outcome.result === undefined ? null : JSON.stringify(outcome.result),
          Date.parse(outcome.settledAt),
          tenantId,
          requestKey
        ]
      }
    ]);
    return this.findIntent(tenantId, requestKey);
  }

  async listOpenIntents(
    tenantId: string,
    limit: number,
    principal?: SyncPrincipal
  ): Promise<SyncPendingIntent[]> {
    const bounded = Math.max(1, limit);
    const result = principal
      ? await this.database.query(
          `SELECT * FROM sync_pending_ops
           WHERE tenant_id=? AND settled_at IS NULL AND principal_type=? AND principal_id=?
           ORDER BY created_at, request_key LIMIT ?`,
          [tenantId, principal.type, principal.id, bounded]
        )
      : await this.database.query(
          `SELECT * FROM sync_pending_ops
           WHERE tenant_id=? AND settled_at IS NULL
           ORDER BY created_at, request_key LIMIT ?`,
          [tenantId, bounded]
        );
    return result.rows.map(intentFromRow);
  }

  async authorizationGeneration(tenantId: string): Promise<string> {
    const result = await this.database.query(
      'SELECT generation FROM sync_authorizations WHERE tenant_id=?',
      [tenantId]
    );
    const row = result.rows[0];
    return String(row ? num(row['generation']) : 0);
  }

  async bumpAuthorization(tenantId: string, now: Date): Promise<string> {
    return this.database.coordinate(`sync-authorization:${tenantId}`, async () => {
      const current = Number(await this.authorizationGeneration(tenantId));
      const next = current + 1;
      await this.database.transaction([
        {
          sql: `INSERT INTO sync_authorizations (tenant_id,generation,updated_at)
            VALUES (?,?,?)
            ON CONFLICT(tenant_id) DO UPDATE SET
              generation=excluded.generation, updated_at=excluded.updated_at`,
          params: [tenantId, next, now.getTime()]
        }
      ]);
      return String(next);
    });
  }
}
