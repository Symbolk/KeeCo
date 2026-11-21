/**
 * PostgreSQL twin of the EC-06a remote-delegation inbox (target side, cloud
 * deployments). Same contract and case semantics as the SQLite twin — see
 * delegation-inbox.ts (R01/R06/R07/R17/R18/R19/R20) and
 * delegation-inbox-sqlite.ts; only the durability substrate differs.
 *
 * DDL: PG schema changes are numbered SQL migrations applied by
 * `npm run db:migrate` — runtime code never issues DDL against the shared
 * schema. THIS file therefore EXPORTS the inbox DDL
 * (DELEGATION_INBOX_PG_DDL) for the 'delegations' PG migration (numbering
 * pending A01 — mailbox request filed; same rule as A03's sync PG tables)
 * and initialize() is a fail-closed existence probe, never a creator.
 * Epoch-ms columns are BIGINT: SQLite INTEGER is 64-bit and int4 would
 * overflow in 2038.
 *
 * Concurrency: every multi-step mutation runs as ONE transaction that first
 * takes `pg_advisory_xact_lock` on the same key family the SQLite twin
 * serializes on (`delegation-inbox:<tenantId>`), so the all-or-nothing
 * boundaries the contract demands hold verbatim. State transitions are
 * conditional UPDATEs — CAS by state; an earlier fact always wins over a
 * late one.
 */
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type {
  DelegationInboxOrderRecord,
  DelegationInboxOrderState,
  DelegationInboxReceipt,
  DelegationInboxStore,
  DelegationOrderIdentity,
  DelegationOrderPayload,
  DelegationPostReceiveRejectReason,
  ReceiveCancelOutcome,
  ReceiveOrderOutcome,
  RenewOrderOutcome
} from './delegation-inbox.js';
import {
  canonicalEpochMs,
  canonicalSeq,
  readCanonicalInteger
} from './delegation-canonical-integers.js';

/** Hand this constant to the numbered 'delegations' PG migration (A01 owns
 *  the file number; the column set mirrors the SQLite v1 twin verbatim). */
export const DELEGATION_INBOX_PG_DDL = `
CREATE TABLE IF NOT EXISTS delegation_inbox_orders (
  tenant_id TEXT NOT NULL,
  order_key TEXT NOT NULL,
  initiator_scope TEXT NOT NULL,
  initiator_seq INTEGER NOT NULL,
  order_digest TEXT NOT NULL,
  task_prompt TEXT NOT NULL,
  result_schema TEXT NOT NULL,
  context TEXT NOT NULL,
  authority_ceiling TEXT NOT NULL DEFAULT 'null',
  hard_deadline BIGINT NOT NULL,
  budget_reference TEXT,
  materials_digest TEXT,
  materials TEXT,
  session_ref TEXT NOT NULL,
  delegation_ref TEXT NOT NULL,
  state TEXT NOT NULL
    CHECK (state IN ('received', 'accepted', 'rejected', 'cancel_barred',
                     'canceling', 'completed', 'failed', 'result_expired')),
  reject_reason TEXT
    -- 十二轮 v1 修订（无已应用实例，与 SQLite 孪生同词表）：+budget_unprepared。
    -- 十三轮 v1 修订（同上）：+authority_transferred，R09 代次守卫的永久拒绝词。
    CHECK (reject_reason IS NULL OR reject_reason IN
           ('hard_deadline_passed', 'window_closed', 'order_conflict',
            'execution_unavailable', 'budget_unprepared', 'authority_transferred')),
  run_id TEXT,
  result_digest TEXT,
  result_retained_until BIGINT,
  received_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, order_key)
);
CREATE INDEX IF NOT EXISTS delegation_inbox_orders_recoverable
  ON delegation_inbox_orders (state, received_at)
  WHERE state IN ('received', 'completed');
-- 十六轮 v1 修订（与 SQLite 孪生同步）：R13 有界拒绝的容量探测索引——
-- partial index 只含未决行，探测最多扫 cap 行。
CREATE INDEX IF NOT EXISTS delegation_inbox_orders_live
  ON delegation_inbox_orders (tenant_id, state)
  WHERE state IN ('received', 'accepted', 'canceling');

CREATE TABLE IF NOT EXISTS delegation_inbox_watermarks (
  tenant_id TEXT NOT NULL,
  initiator_scope TEXT NOT NULL,
  closed_through INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, initiator_scope)
);

CREATE TABLE IF NOT EXISTS delegation_inbox_renewals (
  tenant_id TEXT NOT NULL,
  order_key TEXT NOT NULL,
  renewal_seq INTEGER NOT NULL,
  extended_deadline BIGINT NOT NULL,
  requested_at BIGINT NOT NULL,
  applied_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, order_key, renewal_seq)
);
`;

export const DELEGATION_PREPARATION_PG_DDL =
  "-- Admission dependency belongs to the original inbox; no new task lifecycle.\nALTER TABLE delegation_inbox_orders ADD COLUMN preparation_waiting TEXT\n  CHECK (preparation_waiting IS NULL OR preparation_waiting IN ('materials','tools'));\n";

type Row = QueryResultRow;
// pg returns BIGINT as string and NULL as null — coerce like the SQLite twin,
// except lossy: R22 routes every persisted integer through the safe-read
// guard so a hand-corrupted out-of-range row REFUSES instead of returning a
// silently rounded comparison key (write-boundary validation keeps every
// protocol-written row inside the lossless range in the first place).
const num = (value: unknown): number =>
  value === null || value === undefined ? 0 : readCanonicalInteger(value, 'inbox row');
const text = (value: unknown): string => String(value ?? '');
const json = (value: unknown): unknown => {
  if (value === null || value === undefined || value === '') return null;
  return JSON.parse(String(value)) as unknown;
};

function toReceipt(row: Row): DelegationInboxReceipt {
  return {
    orderKey: text(row['order_key']),
    state: text(row['state']) as DelegationInboxOrderState,
    runId: row['run_id'] == null ? null : text(row['run_id']),
    rejectReason:
      row['reject_reason'] == null
        ? null
        : (text(row['reject_reason']) as DelegationInboxReceipt['rejectReason']),
    resultDigest: row['result_digest'] == null ? null : text(row['result_digest']),
    resultRetainedUntil:
      row['result_retained_until'] == null ? null : num(row['result_retained_until']),
    hardDeadline: num(row['hard_deadline'])
  };
}

function toOrder(row: Row): DelegationInboxOrderRecord {
  return {
    ...toReceipt(row),
    preparationWaiting:
      row['state'] === 'received'
        ? (row['preparation_waiting'] as 'materials' | 'tools' | null)
        : null,
    initiatorScope: text(row['initiator_scope']),
    initiatorSeq: num(row['initiator_seq']),
    orderDigest: text(row['order_digest']),
    taskPrompt: text(row['task_prompt']),
    resultSchema: json(row['result_schema']),
    context: json(row['context']),
    authorityCeiling: json(row['authority_ceiling']),
    hardDeadline: num(row['hard_deadline']),
    budgetReference: row['budget_reference'] == null ? null : text(row['budget_reference']),
    materials: json(row['materials']),
    materialsDigest: row['materials_digest'] == null ? null : text(row['materials_digest']),
    sessionRef: text(row['session_ref']),
    delegationRef: text(row['delegation_ref']),
    receivedAt: num(row['received_at']),
    updatedAt: num(row['updated_at'])
  };
}

const ORDER_COLUMNS = `tenant_id, order_key, initiator_scope, initiator_seq, order_digest,
  task_prompt, result_schema, context, authority_ceiling, hard_deadline, budget_reference,
  materials_digest, materials, session_ref, delegation_ref, state, reject_reason, run_id,
  result_digest, result_retained_until, received_at, updated_at, preparation_waiting`;

export class PgDelegationInboxStore implements DelegationInboxStore {
  private readonly pool: Pool;
  private readonly maxLiveOrders: number | undefined;

  constructor(pool: Pool, options?: { maxLiveOrders?: number }) {
    this.pool = pool;
    if (
      options?.maxLiveOrders !== undefined &&
      (!Number.isSafeInteger(options.maxLiveOrders) || options.maxLiveOrders <= 0)
    ) {
      // Composition bug — fail at construction, never at order intake.
      throw new TypeError('maxLiveOrders must be a positive safe integer');
    }
    this.maxLiveOrders = options?.maxLiveOrders;
  }

  async initialize(): Promise<void> {
    // The renewals table is probed too: 0275 creates all three in one
    // transaction, so a normal install never hits the missing branch — this
    // only catches hand-split schemas, where an unprobed renewals table
    // would surface later at renewOrder instead of at startup.
    const expected = [
      'delegation_inbox_orders',
      'delegation_inbox_watermarks',
      'delegation_inbox_renewals'
    ];
    const result = await this.pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema()
         AND table_name IN ('delegation_inbox_orders', 'delegation_inbox_watermarks',
                            'delegation_inbox_renewals')`
    );
    const found = new Set(result.rows.map((row) => row.table_name));
    const missing = expected.filter((name) => !found.has(name));
    if (missing.length > 0) {
      throw new Error(
        `delegation inbox PG tables missing (${missing.join(', ')}) — the 'delegations' PG migration has not run`
      );
    }
  }

  private lockKey(tenantId: string): string {
    return `delegation-inbox:${tenantId}`;
  }

  /** One transaction per multi-step mutation, serialized on the same key
   *  family the SQLite twin's coordinate uses (contract requirement). */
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
      `SELECT ${ORDER_COLUMNS} FROM delegation_inbox_orders
       WHERE tenant_id=$1 AND order_key=$2`,
      [tenantId, orderKey]
    );
    return result.rows[0] ?? null;
  }

  private async closedThrough(
    db: PoolClient,
    tenantId: string,
    initiatorScope: string
  ): Promise<number> {
    const result = await db.query(
      `SELECT closed_through FROM delegation_inbox_watermarks
       WHERE tenant_id=$1 AND initiator_scope=$2`,
      [tenantId, initiatorScope]
    );
    const row = result.rows[0] as Row | undefined;
    return row ? num(row['closed_through']) : 0;
  }

  async receiveOrder(
    tenantId: string,
    identity: DelegationOrderIdentity,
    payload: DelegationOrderPayload,
    now: Date
  ): Promise<ReceiveOrderOutcome> {
    // R22: refuse non-canonical integers before any compare or write (the
    // BIGINT round-trip is lossless only inside the safe range).
    canonicalSeq(identity.initiatorSeq, 'identity.initiatorSeq');
    canonicalEpochMs(payload.hardDeadline, 'payload.hardDeadline');
    return this.withTenantLock(tenantId, async (client) => {
      const existing = await this.selectOrder(client, tenantId, identity.orderKey);
      if (existing) {
        // R01: same key + same digest replays the standing receipt; R07: a
        // divergent digest is a conflict, never a second execution.
        return text(existing['order_digest']) === identity.orderDigest
          ? ({ outcome: 'replay', receipt: toReceipt(existing) } as const)
          : ({ outcome: 'conflict', receipt: toReceipt(existing) } as const);
      }
      // R18: the durable watermark rejects replayed windows even after the
      // order row itself has been collected — "no row found" never implies
      // "create one".
      const closed = await this.closedThrough(client, tenantId, identity.initiatorScope);
      if (identity.initiatorSeq <= closed) {
        return { outcome: 'rejected', reason: 'window_closed' } as const;
      }
      // R13 队列满 (see the SQLite twin for the normative ordering comment):
      // transient pause, zero durable trace, bounded probe over the live
      // partial index — a row at OFFSET cap−1 ⇔ ≥ cap unresolved orders.
      if (this.maxLiveOrders !== undefined) {
        const probe = await client.query(
          `SELECT 1 FROM delegation_inbox_orders
           WHERE tenant_id=$1 AND state IN ('received','accepted','canceling')
           LIMIT 1 OFFSET $2`,
          [tenantId, this.maxLiveOrders - 1]
        );
        if (probe.rows.length > 0) {
          return { outcome: 'paused', reason: 'queue_full' } as const;
        }
      }
      // R06: hard deadline is checked BEFORE any durable acceptance.
      const state: 'received' | 'rejected' =
        now.getTime() >= payload.hardDeadline ? 'rejected' : 'received';
      await client.query(
        `INSERT INTO delegation_inbox_orders
           (${ORDER_COLUMNS})
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
        [
          tenantId,
          identity.orderKey,
          identity.initiatorScope,
          identity.initiatorSeq,
          identity.orderDigest,
          payload.taskPrompt,
          JSON.stringify(payload.resultSchema ?? null),
          JSON.stringify(payload.context ?? null),
          JSON.stringify(payload.authorityCeiling ?? null),
          payload.hardDeadline,
          payload.budgetReference,
          payload.materialsDigest,
          JSON.stringify(payload.materials ?? null),
          payload.sessionRef,
          payload.delegationRef,
          state,
          state === 'rejected' ? 'hard_deadline_passed' : null,
          null,
          null,
          null,
          now.getTime(),
          now.getTime(),
          null
        ]
      );
      return state === 'rejected'
        ? ({ outcome: 'rejected', reason: 'hard_deadline_passed' } as const)
        : ({ outcome: 'created' } as const);
    });
  }

  async receiveCancel(
    tenantId: string,
    orderKey: string,
    now: Date
  ): Promise<ReceiveCancelOutcome> {
    return this.withTenantLock(tenantId, async (client) => {
      const row = await this.selectOrder(client, tenantId, orderKey);
      if (!row) return { outcome: 'unknown_order' } as const;
      const state = text(row['state']);
      // R17: cancel before accept bars the order — the accept CAS can then
      // never fire. Idempotent on repeat cancels.
      if (state === 'received' || state === 'cancel_barred') {
        await client.query(
          `UPDATE delegation_inbox_orders SET state='cancel_barred', updated_at=$1
           WHERE tenant_id=$2 AND order_key=$3 AND state IN ('received','cancel_barred')`,
          [now.getTime(), tenantId, orderKey]
        );
        const barred = await this.selectOrder(client, tenantId, orderKey);
        return { outcome: 'barred', receipt: toReceipt(barred!) };
      }
      if (state === 'accepted' || state === 'canceling') {
        await client.query(
          `UPDATE delegation_inbox_orders SET state='canceling', updated_at=$1
           WHERE tenant_id=$2 AND order_key=$3 AND state IN ('accepted','canceling')`,
          [now.getTime(), tenantId, orderKey]
        );
        const canceling = await this.selectOrder(client, tenantId, orderKey);
        return { outcome: 'canceling', receipt: toReceipt(canceling!) };
      }
      // Terminal: report the standing facts (R05) — no pretend cancel.
      return { outcome: 'terminal', receipt: toReceipt(row) };
    });
  }

  async renewOrder(
    tenantId: string,
    orderKey: string,
    renewal: { renewalSeq: number; extendedDeadline: number; requestedAt: number },
    now: Date
  ): Promise<RenewOrderOutcome> {
    // R22: prior-row equality and the BIGINT write compare/store exact
    // integers only — refuse non-canonical values up front.
    canonicalSeq(renewal.renewalSeq, 'renewal.renewalSeq');
    canonicalEpochMs(renewal.extendedDeadline, 'renewal.extendedDeadline');
    canonicalEpochMs(renewal.requestedAt, 'renewal.requestedAt');
    return this.withTenantLock(tenantId, async (client) => {
      const prior = await client.query(
        `SELECT extended_deadline FROM delegation_inbox_renewals
         WHERE tenant_id=$1 AND order_key=$2 AND renewal_seq=$3`,
        [tenantId, orderKey, renewal.renewalSeq]
      );
      const existing = prior.rows[0];
      if (existing) {
        // Idempotent by (orderKey, renewalSeq): same deadline replays the
        // standing receipt, a divergent one conflicts (R07's rule).
        const row = (await this.selectOrder(client, tenantId, orderKey))!;
        return readCanonicalInteger(existing['extended_deadline'], 'extended_deadline') ===
          renewal.extendedDeadline
          ? ({ outcome: 'replay', receipt: toReceipt(row) } as const)
          : ({ outcome: 'conflict', receipt: toReceipt(row) } as const);
      }
      const row = await this.selectOrder(client, tenantId, orderKey);
      if (!row) return { outcome: 'rejected', reason: 'unknown_order', receipt: null } as const;
      const state = text(row['state']);
      if (state !== 'received' && state !== 'accepted') {
        // Terminal / barred / revocation in flight: 撤销停止新动作 (R15).
        return { outcome: 'rejected', reason: 'terminal', receipt: toReceipt(row) } as const;
      }
      const current = num(row['hard_deadline']);
      if (now.getTime() >= current) {
        // The window already closed — a renewal cannot resurrect it (R06).
        return { outcome: 'rejected', reason: 'expired', receipt: toReceipt(row) } as const;
      }
      if (renewal.extendedDeadline <= current) {
        return { outcome: 'rejected', reason: 'not_earlier', receipt: toReceipt(row) } as const;
      }
      // Deadline move + audit row in ONE transaction (the lock already
      // holds); the CAS conditions live in the WHERE clause, so a deadline
      // that moved under us fails here and re-converges.
      const applied = await client.query(
        `UPDATE delegation_inbox_orders SET hard_deadline=$1, updated_at=$2
         WHERE tenant_id=$3 AND order_key=$4 AND state IN ('received','accepted')
           AND hard_deadline=$5`,
        [renewal.extendedDeadline, now.getTime(), tenantId, orderKey, current]
      );
      if (!((applied.rowCount ?? 0) > 0)) {
        const fresh = (await this.selectOrder(client, tenantId, orderKey))!;
        return {
          outcome: 'rejected',
          reason:
            num(fresh['hard_deadline']) >= renewal.extendedDeadline ? 'not_earlier' : 'expired',
          receipt: toReceipt(fresh)
        } as const;
      }
      await client.query(
        `INSERT INTO delegation_inbox_renewals
           (tenant_id, order_key, renewal_seq, extended_deadline, requested_at, applied_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          tenantId,
          orderKey,
          renewal.renewalSeq,
          renewal.extendedDeadline,
          renewal.requestedAt,
          now.getTime()
        ]
      );
      return {
        outcome: 'applied',
        receipt: toReceipt((await this.selectOrder(client, tenantId, orderKey))!)
      } as const;
    });
  }

  async recordPreparationWaiting(
    tenantId: string,
    orderKey: string,
    reason: 'materials' | 'tools',
    now: Date
  ): Promise<void> {
    await this.pool.query(
      "UPDATE delegation_inbox_orders SET preparation_waiting=$1,updated_at=$2 WHERE tenant_id=$3 AND order_key=$4 AND state='received'",
      [reason, now.getTime(), tenantId, orderKey]
    );
  }

  async acceptOrder(
    tenantId: string,
    orderKey: string,
    runId: string,
    now: Date
  ): Promise<DelegationInboxOrderRecord | null> {
    return this.withTenantLock(tenantId, async (client) => {
      const result = await client.query(
        `UPDATE delegation_inbox_orders SET state='accepted', preparation_waiting=NULL, run_id=$1, updated_at=$2
         WHERE tenant_id=$3 AND order_key=$4 AND state='received'`,
        [runId, now.getTime(), tenantId, orderKey]
      );
      if (!((result.rowCount ?? 0) > 0)) return null;
      return toOrder((await this.selectOrder(client, tenantId, orderKey))!);
    });
  }

  async rejectOrder(
    tenantId: string,
    orderKey: string,
    reason: DelegationPostReceiveRejectReason,
    now: Date
  ): Promise<DelegationInboxOrderRecord | null> {
    return this.withTenantLock(tenantId, async (client) => {
      const result = await client.query(
        `UPDATE delegation_inbox_orders SET state='rejected', reject_reason=$1, updated_at=$2
         WHERE tenant_id=$3 AND order_key=$4 AND state='received'`,
        [reason, now.getTime(), tenantId, orderKey]
      );
      if (!((result.rowCount ?? 0) > 0)) return null;
      return toOrder((await this.selectOrder(client, tenantId, orderKey))!);
    });
  }

  async settleOrder(
    tenantId: string,
    orderKey: string,
    settlement:
      | { status: 'completed'; resultDigest: string; retainedUntil: number }
      | { status: 'failed'; resultDigest: string | null },
    now: Date
  ): Promise<DelegationInboxOrderRecord | null> {
    return this.withTenantLock(tenantId, async (client) => {
      const result = await client.query(
        `UPDATE delegation_inbox_orders
         SET state=$1, result_digest=$2, result_retained_until=$3, updated_at=$4
         WHERE tenant_id=$5 AND order_key=$6 AND state IN ('accepted','canceling')`,
        [
          settlement.status,
          settlement.resultDigest,
          settlement.status === 'completed' ? settlement.retainedUntil : null,
          now.getTime(),
          tenantId,
          orderKey
        ]
      );
      if (!((result.rowCount ?? 0) > 0)) return null;
      return toOrder((await this.selectOrder(client, tenantId, orderKey))!);
    });
  }

  async expireResult(
    tenantId: string,
    orderKey: string,
    now: Date
  ): Promise<DelegationInboxReceipt | null> {
    return this.withTenantLock(tenantId, async (client) => {
      const nowMs = now.getTime();
      await client.query(
        `UPDATE delegation_inbox_orders SET state='result_expired', updated_at=$1
         WHERE tenant_id=$2 AND order_key=$3 AND state='completed'
           AND result_retained_until IS NOT NULL AND result_retained_until <= $4`,
        [nowMs, tenantId, orderKey, nowMs]
      );
      const row = await this.selectOrder(client, tenantId, orderKey);
      return row ? toReceipt(row) : null;
    });
  }

  async getReceipt(tenantId: string, orderKey: string): Promise<DelegationInboxReceipt | null> {
    const row = await this.selectOrder(this.pool, tenantId, orderKey);
    return row ? toReceipt(row) : null;
  }

  async getOrder(tenantId: string, orderKey: string): Promise<DelegationInboxOrderRecord | null> {
    const row = await this.selectOrder(this.pool, tenantId, orderKey);
    return row ? toOrder(row) : null;
  }

  async scanRecoverable(
    limit: number,
    now: Date
  ): Promise<readonly { tenantId: string; order: DelegationInboxOrderRecord }[]> {
    // Crash windows: `received` with no run (crash between the durable
    // receive and the accept CAS) and `completed` past retention (expire
    // candidates). Both converge through the facade, never a silent path.
    const result = await this.pool.query(
      `SELECT ${ORDER_COLUMNS} FROM delegation_inbox_orders
       WHERE (state='received')
          OR (state='completed' AND result_retained_until IS NOT NULL
              AND result_retained_until <= $1)
       ORDER BY received_at ASC, order_key ASC LIMIT $2`,
      [now.getTime(), limit]
    );
    return result.rows.map((row: Row) => ({
      tenantId: text(row['tenant_id']),
      order: toOrder(row)
    }));
  }

  async scanRecoverableForTenant(
    tenantId: string,
    limit: number,
    now: Date
  ): Promise<readonly DelegationInboxOrderRecord[]> {
    if (!Number.isSafeInteger(limit) || limit <= 0) return [];
    const result = await this.pool.query(
      `SELECT ${ORDER_COLUMNS} FROM delegation_inbox_orders
       WHERE tenant_id=$1
         AND ((state='received')
           OR (state='completed' AND result_retained_until IS NOT NULL
               AND result_retained_until <= $2))
       ORDER BY received_at ASC, order_key ASC LIMIT $3`,
      [tenantId, now.getTime(), limit]
    );
    return result.rows.map((row: Row) => toOrder(row));
  }

  async listRecoveryTenants(limit: number, now: Date): Promise<readonly string[]> {
    if (!Number.isSafeInteger(limit) || limit <= 0) return [];
    // Crash-window tenants, oldest window first. GROUP BY collapses one
    // tenant's backlog to a single enumeration slot, so no tenant can push
    // another out of this bounded pass; cross-pass fairness is the caller's
    // loop, not a global oldest-first promise.
    const result = await this.pool.query(
      `SELECT tenant_id FROM delegation_inbox_orders
       WHERE (state='received')
          OR (state='completed' AND result_retained_until IS NOT NULL
              AND result_retained_until <= $1)
       GROUP BY tenant_id
       ORDER BY MIN(received_at) ASC, tenant_id ASC LIMIT $2`,
      [now.getTime(), limit]
    );
    return result.rows.map((row: Row) => text(row['tenant_id']));
  }

  async scanLive(tenantId: string, limit: number): Promise<readonly DelegationInboxOrderRecord[]> {
    const result = await this.pool.query(
      `SELECT ${ORDER_COLUMNS} FROM delegation_inbox_orders
       WHERE tenant_id=$1 AND state IN ('accepted','canceling')
       ORDER BY received_at ASC, order_key ASC LIMIT $2`,
      [tenantId, limit]
    );
    return result.rows.map((row: Row) => toOrder(row));
  }

  async findOrderByRun(
    tenantId: string,
    runId: string
  ): Promise<DelegationInboxOrderRecord | null> {
    // Statement mirror of the SQLite twin (accept CAS owns run_id writes):
    // deterministic tie-break, never a folded duplicate.
    const result = await this.pool.query(
      `SELECT ${ORDER_COLUMNS} FROM delegation_inbox_orders
       WHERE tenant_id=$1 AND run_id=$2
       ORDER BY initiator_seq DESC, order_key DESC LIMIT 1`,
      [tenantId, runId]
    );
    return result.rows.length ? toOrder(result.rows[0] as Row) : null;
  }

  async collectRetained(tenantId: string, now: Date, limit: number): Promise<number> {
    return this.withTenantLock(tenantId, async (client) => {
      const result = await client.query(
        `SELECT order_key, initiator_scope, initiator_seq FROM delegation_inbox_orders
         WHERE tenant_id=$1 AND state IN ('rejected','cancel_barred','completed','failed','result_expired')
           AND (result_retained_until IS NULL OR result_retained_until <= $2)
         ORDER BY received_at ASC LIMIT $3`,
        [tenantId, now.getTime(), limit]
      );
      const rows = result.rows as Row[];
      if (rows.length === 0) return 0;
      for (const row of rows) {
        // R18: advance the watermark FIRST — it survives the row, so a
        // replayed window stays rejected after collection. Monotonic only.
        await client.query(
          `INSERT INTO delegation_inbox_watermarks (tenant_id, initiator_scope, closed_through)
           VALUES ($1,$2,$3)
           ON CONFLICT (tenant_id, initiator_scope) DO UPDATE
             SET closed_through = GREATEST(
                   delegation_inbox_watermarks.closed_through, excluded.closed_through)`,
          [tenantId, text(row['initiator_scope']), num(row['initiator_seq'])]
        );
        await client.query(
          `DELETE FROM delegation_inbox_orders WHERE tenant_id=$1 AND order_key=$2`,
          [tenantId, text(row['order_key'])]
        );
      }
      // One COMMIT covers every watermark+delete pair — the GC either
      // advances the watermarks AND drops the rows, or does neither.
      return rows.length;
    });
  }
}
