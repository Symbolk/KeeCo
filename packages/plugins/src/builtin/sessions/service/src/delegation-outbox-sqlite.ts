import type { DelegationOrderPayload } from './delegation-inbox.js';
/**
 * SQLite twin of the EC-06a INITIATOR-side delegation outbox — the durable
 * memory of WHAT this node ordered on which target, so a crashed desktop
 * host can re-send orders with byte-identical semantics (R01: same key +
 * same digest replays the target's standing receipt; a re-DERIVED payload
 * could drift and turn a replay into a conflict, so the outbox stores the
 * exact payload it sealed, never a reconstruction).
 *
 * DDL: THIS file is the sole writer of the 'delegations' SQLite domain's v2
 * tables — `delegation_outbox_orders` / `delegation_initiator_seqs` (v1
 * owns the target-side inbox tables in delegation-inbox-sqlite.ts; same
 * domain, same single-writer rule, registered in the A04 mailbox).
 *
 * Concurrency: mutations serialize on `delegation-outbox:<tenantId>` and
 * commit as one transaction batch (coordinate is not reentrant). The seq
 * allocator is monotonic per (tenant, initiatorScope) — the initiator-side
 * mirror of the target's closed watermark ordering.
 */
import type { DelegationOutboxOrder, DelegationOutboxStore } from './delegation-initiator.js';
import type { SessionSqlValue, SessionSqliteDatabase } from './sqlite.js';
import { readCanonicalInteger } from './delegation-canonical-integers.js';

export const DELEGATION_OUTBOX_SCHEMA_VERSION = 2;

export const DELEGATION_OUTBOX_SCHEMA_SQL = `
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
  cancel_requested_at INTEGER,
  renewal_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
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

type Row = Record<string, SessionSqlValue>;
const num = (value: SessionSqlValue | undefined): number =>
  value === null || value === undefined ? 0 : Number(value);
const text = (value: SessionSqlValue | undefined): string => String(value ?? '');

export class SqliteDelegationOutboxStore implements DelegationOutboxStore {
  constructor(private readonly database: SessionSqliteDatabase) {}

  async initialize(): Promise<void> {
    // Restart-safe domain migration (same gate as the inbox store, one step
    // later in the chain): the driver REFUSES a migrate() behind the
    // recorded 'delegations' version, so this v2 step must be gated —
    // unconditional throws once v3 (usage) has been applied. `recorded === 2`
    // still re-runs as the driver's checksum-verifying no-op.
    const recorded = await this.database.query(
      'SELECT version FROM keeco_schema_versions WHERE domain=?',
      ['delegations']
    );
    const version = Number(recorded.rows[0]?.['version'] ?? 0);
    if (version <= DELEGATION_OUTBOX_SCHEMA_VERSION)
      await this.database.migrate('delegations', DELEGATION_OUTBOX_SCHEMA_VERSION, [
        { sql: DELEGATION_OUTBOX_SCHEMA_SQL, script: true }
      ]);
  }

  private lockKey(tenantId: string): string {
    return `delegation-outbox:${tenantId}`;
  }

  async nextSeq(tenantId: string, initiatorScope: string): Promise<number> {
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      await this.database.query(
        `INSERT INTO delegation_initiator_seqs (tenant_id, initiator_scope, last_seq)
         VALUES (?,?,1)
         ON CONFLICT (tenant_id, initiator_scope)
           DO UPDATE SET last_seq = delegation_initiator_seqs.last_seq + 1`,
        [tenantId, initiatorScope]
      );
      const result = await this.database.query(
        `SELECT last_seq FROM delegation_initiator_seqs
         WHERE tenant_id=? AND initiator_scope=?`,
        [tenantId, initiatorScope]
      );
      const row = result.rows[0] as Row | undefined;
      // R22: the allocated seq is a protocol version value — refuse rather
      // than hand out a lossy one (allocation is bounded far below 2^53 in
      // practice; this guards corrupted/foreign rows honestly).
      return readCanonicalInteger(row?.['last_seq'], 'last_seq');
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
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      const existing = await this.selectOrder(tenantId, input.orderKey);
      if (existing) {
        return existing.orderDigest === input.orderDigest
          ? { outcome: 'replay' }
          : { outcome: 'conflict' };
      }
      await this.database.query(
        `INSERT INTO delegation_outbox_orders
           (tenant_id, order_key, initiator_scope, initiator_seq, order_digest, payload,
            target_scope, session_id, delegation_id, cancel_requested_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,NULL,?,?)`,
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
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      const result = await this.database.query(
        `UPDATE delegation_outbox_orders SET cancel_requested_at=?, updated_at=?
         WHERE tenant_id=? AND order_key=?`,
        [now.getTime(), now.getTime(), tenantId, orderKey]
      );
      return num(result.changes) > 0;
    });
  }

  async nextRenewalSeq(tenantId: string, orderKey: string): Promise<number> {
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      const result = await this.database.query(
        `UPDATE delegation_outbox_orders
         SET renewal_seq = renewal_seq + 1
         WHERE tenant_id=? AND order_key=?`,
        [tenantId, orderKey]
      );
      if (num(result.changes) === 0) return 0;
      const row = await this.selectOrder(tenantId, orderKey);
      // R22 twin of nextSeq's guard.
      return readCanonicalInteger(row?.['renewal_seq'], 'renewal_seq');
    });
  }

  async getOrder(tenantId: string, orderKey: string): Promise<DelegationOutboxOrder | null> {
    const row = await this.selectOrder(tenantId, orderKey);
    return row ? toOrder(row) : null;
  }

  async listBySession(
    tenantId: string,
    sessionId: string
  ): Promise<readonly DelegationOutboxOrder[]> {
    const result = await this.database.query(
      `SELECT * FROM delegation_outbox_orders WHERE tenant_id=? AND session_id=?
       ORDER BY initiator_seq ASC, order_key ASC`,
      [tenantId, sessionId]
    );
    return (result.rows as Row[]).map(toOrder);
  }

  // A05 read seam (二十三轮): read-only join key for the delegation views —
  // no coordinate lock (a pure SELECT races nothing that mutates these rows'
  // identity), latest-by-seq only as defense in depth.
  async getOrderByDelegation(
    tenantId: string,
    sessionId: string,
    delegationId: string
  ): Promise<DelegationOutboxOrder | null> {
    const result = await this.database.query(
      `SELECT * FROM delegation_outbox_orders
       WHERE tenant_id=? AND session_id=? AND delegation_id=?
       ORDER BY initiator_seq DESC, order_key DESC
       LIMIT 1`,
      [tenantId, sessionId, delegationId]
    );
    const row = (result.rows as Row[])[0];
    return row ? toOrder(row) : null;
  }

  private async selectOrder(tenantId: string, orderKey: string): Promise<Row | null> {
    const result = await this.database.query(
      `SELECT * FROM delegation_outbox_orders WHERE tenant_id=? AND order_key=?`,
      [tenantId, orderKey]
    );
    return (result.rows[0] as Row | undefined) ?? null;
  }
}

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
