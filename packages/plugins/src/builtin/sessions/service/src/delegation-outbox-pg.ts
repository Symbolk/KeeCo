import type { DelegationOrderPayload } from './delegation-inbox.js';
/**
 * PostgreSQL twin of the EC-06a INITIATOR-side delegation outbox (cloud
 * initiator deployments). Same contract as the SQLite twin — see
 * delegation-outbox-sqlite.ts: the durable memory of WHAT this node ordered
 * on which target, so re-sends carry byte-identical semantics (R01: same
 * key + same digest replays the target's standing receipt; a re-DERIVED
 * payload could drift and turn a replay into a conflict, so the payload is
 * stored verbatim as TEXT — never JSONB, which would normalize the document
 * and break the twin's byte-faithfulness).
 *
 * DDL: exported as DELEGATION_OUTBOX_PG_DDL for the numbered 'delegations'
 * PG migration (A01 owns the file number — mailbox request filed; runtime
 * code never issues DDL against the shared schema). initialize() is a
 * fail-closed existence probe, never a creator. Epoch-ms columns are BIGINT
 * (SQLite INTEGER is 64-bit; int4 overflows in 2038).
 *
 * Concurrency: multi-step mutations run as ONE transaction serialized on
 * `pg_advisory_xact_lock('delegation-outbox:<tenantId>')` — the same key
 * family the SQLite twin's coordinate uses. Single-statement mutations
 * (markCancelRequested) rely on PG's own statement atomicity.
 */
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { DelegationOutboxOrder, DelegationOutboxStore } from './delegation-initiator.js';
import { readCanonicalInteger } from './delegation-canonical-integers.js';

/** Hand this constant to the numbered 'delegations' PG migration (A01 owns
 *  the file number; the column set mirrors the SQLite v2 twin verbatim). */
export const DELEGATION_OUTBOX_PG_DDL = `
CREATE TABLE IF NOT EXISTS delegation_outbox_orders (
  tenant_id TEXT NOT NULL,
  order_key TEXT NOT NULL,
  initiator_scope TEXT NOT NULL,
  initiator_seq INTEGER NOT NULL,
  order_digest TEXT NOT NULL,
  payload TEXT NOT NULL,
  target_scope TEXT NOT NULL,
  session_id TEXT NOT NULL,
  delegation_id TEXT NOT NULL,
  cancel_requested_at BIGINT,
  renewal_seq INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, order_key)
);
CREATE INDEX IF NOT EXISTS delegation_outbox_orders_session
  ON delegation_outbox_orders (tenant_id, session_id);

CREATE TABLE IF NOT EXISTS delegation_initiator_seqs (
  tenant_id TEXT NOT NULL,
  initiator_scope TEXT NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, initiator_scope)
);
`;

type Row = QueryResultRow;
// R22: BIGINT epoch-ms reads refuse out-of-range rows instead of rounding
// (write-boundary validation keeps protocol rows lossless; see
// delegation-canonical-integers.ts).
const num = (value: unknown): number =>
  value === null || value === undefined ? 0 : readCanonicalInteger(value, 'outbox row');
const text = (value: unknown): string => String(value ?? '');

function toOrder(row: Row): DelegationOutboxOrder {
  return {
    orderKey: text(row['order_key']),
    initiatorScope: text(row['initiator_scope']),
    initiatorSeq: num(row['initiator_seq']),
    orderDigest: text(row['order_digest']),
    payload: JSON.parse(text(row['payload'])) as DelegationOrderPayload,
    targetScope: text(row['target_scope']),
    sessionId: text(row['session_id']),
    delegationId: text(row['delegation_id']),
    cancelRequestedAt: row['cancel_requested_at'] == null ? null : num(row['cancel_requested_at']),
    renewalSeq: num(row['renewal_seq']),
    createdAt: num(row['created_at']),
    updatedAt: num(row['updated_at'])
  };
}

export class PgDelegationOutboxStore implements DelegationOutboxStore {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async initialize(): Promise<void> {
    const result = await this.pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema()
         AND table_name IN ('delegation_outbox_orders', 'delegation_initiator_seqs')`
    );
    const found = new Set(result.rows.map((row) => row.table_name));
    const missing = ['delegation_outbox_orders', 'delegation_initiator_seqs'].filter(
      (name) => !found.has(name)
    );
    if (missing.length > 0) {
      throw new Error(
        `delegation outbox PG tables missing (${missing.join(', ')}) — the 'delegations' PG migration has not run`
      );
    }
  }

  private lockKey(tenantId: string): string {
    return `delegation-outbox:${tenantId}`;
  }

  private async withTenantLock<T>(
    tenantId: string,
    run: (client: PoolClient) => Promise<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        this.lockKey(tenantId)
      ]);
      const value = await run(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async selectOrder(
    db: Pool | PoolClient,
    tenantId: string,
    orderKey: string
  ): Promise<Row | null> {
    const result = await db.query(
      `SELECT * FROM delegation_outbox_orders WHERE tenant_id=$1 AND order_key=$2`,
      [tenantId, orderKey]
    );
    return result.rows[0] ?? null;
  }

  async nextSeq(tenantId: string, initiatorScope: string): Promise<number> {
    return this.withTenantLock(tenantId, async (client) => {
      // RETURNING gives the incremented value atomically with the upsert —
      // no read-after-write race the SQLite twin had to lock around.
      const result = await client.query(
        `INSERT INTO delegation_initiator_seqs (tenant_id, initiator_scope, last_seq)
         VALUES ($1,$2,1)
         ON CONFLICT (tenant_id, initiator_scope)
           DO UPDATE SET last_seq = delegation_initiator_seqs.last_seq + 1
         RETURNING last_seq`,
        [tenantId, initiatorScope]
      );
      // R22: the allocated seq is a protocol version value — refuse rather
      // than hand out a lossy one (SQLite-twin discipline).
      return readCanonicalInteger(result.rows[0]?.['last_seq'], 'last_seq');
    });
  }

  async recordOrder(
    tenantId: string,
    input: {
      orderKey: string;
      initiatorScope: string;
      initiatorSeq: number;
      orderDigest: string;
      payload: DelegationOrderPayload;
      targetScope: string;
      sessionId: string;
      delegationId: string;
    },
    now: Date
  ): Promise<{ outcome: 'recorded' } | { outcome: 'replay' } | { outcome: 'conflict' }> {
    return this.withTenantLock(tenantId, async (client) => {
      const existing = await this.selectOrder(client, tenantId, input.orderKey);
      if (existing) {
        return text(existing['order_digest']) === input.orderDigest
          ? { outcome: 'replay' }
          : { outcome: 'conflict' };
      }
      await client.query(
        `INSERT INTO delegation_outbox_orders
           (tenant_id, order_key, initiator_scope, initiator_seq, order_digest, payload,
            target_scope, session_id, delegation_id, cancel_requested_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,$10,$11)`,
        [
          tenantId,
          input.orderKey,
          input.initiatorScope,
          input.initiatorSeq,
          input.orderDigest,
          JSON.stringify(input.payload),
          input.targetScope,
          input.sessionId,
          input.delegationId,
          now.getTime(),
          now.getTime()
        ]
      );
      return { outcome: 'recorded' };
    });
  }

  async markCancelRequested(tenantId: string, orderKey: string, now: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE delegation_outbox_orders SET cancel_requested_at=$1, updated_at=$2
       WHERE tenant_id=$3 AND order_key=$4`,
      [now.getTime(), now.getTime(), tenantId, orderKey]
    );
    return (result.rowCount ?? 0) > 0;
  }

  async nextRenewalSeq(tenantId: string, orderKey: string): Promise<number> {
    return this.withTenantLock(tenantId, async (client) => {
      const updated = await client.query(
        `UPDATE delegation_outbox_orders
         SET renewal_seq = renewal_seq + 1
         WHERE tenant_id=$1 AND order_key=$2
         RETURNING renewal_seq`,
        [tenantId, orderKey]
      );
      // R22 twin of nextSeq's guard.
      return readCanonicalInteger(updated.rows[0]?.['renewal_seq'], 'renewal_seq');
    });
  }

  async getOrder(tenantId: string, orderKey: string): Promise<DelegationOutboxOrder | null> {
    const row = await this.selectOrder(this.pool, tenantId, orderKey);
    return row ? toOrder(row) : null;
  }

  async listBySession(
    tenantId: string,
    sessionId: string
  ): Promise<readonly DelegationOutboxOrder[]> {
    const result = await this.pool.query(
      `SELECT * FROM delegation_outbox_orders WHERE tenant_id=$1 AND session_id=$2
       ORDER BY initiator_seq ASC, order_key ASC`,
      [tenantId, sessionId]
    );
    return result.rows.map((row: Row) => toOrder(row));
  }

  // A05 read seam (二十三轮) — PG twin, same shape and same rationale as the
  // SQLite store's getter.
  async getOrderByDelegation(
    tenantId: string,
    sessionId: string,
    delegationId: string
  ): Promise<DelegationOutboxOrder | null> {
    const result = await this.pool.query(
      `SELECT * FROM delegation_outbox_orders
       WHERE tenant_id=$1 AND session_id=$2 AND delegation_id=$3
       ORDER BY initiator_seq DESC, order_key DESC
       LIMIT 1`,
      [tenantId, sessionId, delegationId]
    );
    return result.rows[0] ? toOrder(result.rows[0]) : null;
  }
}
