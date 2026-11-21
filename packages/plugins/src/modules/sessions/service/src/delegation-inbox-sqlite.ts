/**
 * SQLite twin of the EC-06a remote-delegation inbox (target side). See
 * delegation-inbox.ts for the case semantics (R01/R06/R07/R17/R18/R20).
 *
 * DDL: THIS file is the sole writer of the 'delegations' SQLite domain (v1) —
 * `delegation_inbox_orders` / `delegation_inbox_watermarks`. No other domain
 * declares these tables (registered in the A04 mailbox; a PG twin for cloud
 * targets is a later batch over the same contract).
 *
 * Concurrency: every multi-step mutation serializes on
 * `delegation-inbox:<tenantId>` and commits as ONE transaction batch
 * (coordinate is not reentrant; plain queries only under the lock). The
 * accept/cancel transitions are conditional UPDATEs — CAS by state — so a
 * barrier written a microsecond earlier always wins over a late accept.
 */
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
import { canonicalEpochMs, canonicalSeq } from './delegation-canonical-integers.js';
import type { SessionSqlStatement, SessionSqlValue, SessionSqliteDatabase } from './sqlite.js';

export const DELEGATION_INBOX_SCHEMA_VERSION = 1;

export const DELEGATION_INBOX_SCHEMA_SQL = `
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
  hard_deadline INTEGER NOT NULL,
  budget_reference TEXT,
  materials_digest TEXT,
  materials TEXT,
  session_ref TEXT NOT NULL,
  delegation_ref TEXT NOT NULL,
  state TEXT NOT NULL
    CHECK (state IN ('received', 'accepted', 'rejected', 'cancel_barred',
                     'canceling', 'completed', 'failed', 'result_expired')),
  reject_reason TEXT
    -- 十二轮 v1 修订（无已应用实例，同八轮 materials 先例）：+budget_unprepared，
    -- R16/R24 目标侧预算核验的诚实拒绝词（此前折入 execution_unavailable 会丢失
    -- 发起端恢复所需的区分）。
    -- 十三轮 v1 修订（同上无已应用实例）：+authority_transferred，R09 代次守卫的
    -- 永久拒绝词（05c 封印后本节点永不能再受理该会话的委托）。
    CHECK (reject_reason IS NULL OR reject_reason IN
           ('hard_deadline_passed', 'window_closed', 'order_conflict',
            'execution_unavailable', 'budget_unprepared', 'authority_transferred')),
  run_id TEXT,
  result_digest TEXT,
  result_retained_until INTEGER,
  received_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, order_key)
);
CREATE INDEX IF NOT EXISTS delegation_inbox_orders_recoverable
  ON delegation_inbox_orders (state, received_at)
  WHERE state IN ('received', 'completed');
-- 十六轮 v1 修订（无已应用实例，同八轮 materials/十二·十三轮 CHECK 先例）：
-- R13 有界拒绝的容量探测索引——partial index 只含未决行，探测最多扫 cap 行。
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
  extended_deadline INTEGER NOT NULL,
  requested_at INTEGER NOT NULL,
  applied_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, order_key, renewal_seq)
);
`;

type Row = Record<string, SessionSqlValue>;
const num = (value: SessionSqlValue | undefined): number =>
  value === null || value === undefined ? 0 : Number(value);
const text = (value: SessionSqlValue | undefined): string => String(value ?? '');
const json = (value: SessionSqlValue | undefined): unknown => {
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

export class SqliteDelegationInboxStore implements DelegationInboxStore {
  private readonly maxLiveOrders: number | undefined;

  constructor(
    private readonly database: SessionSqliteDatabase,
    private readonly options?: { maxLiveOrders?: number; captureUnknownCancellations?: boolean }
  ) {
    if (
      options?.maxLiveOrders !== undefined &&
      (!Number.isSafeInteger(options.maxLiveOrders) || options.maxLiveOrders <= 0)
    ) {
      // A non-positive or fractional cap is a composition bug — fail at
      // construction, never at order intake (same discipline as the facade's
      // both-or-neither fence guard).
      throw new TypeError('maxLiveOrders must be a positive safe integer');
    }
    this.maxLiveOrders = options?.maxLiveOrders;
  }

  async initialize(): Promise<void> {
    if (this.options?.captureUnknownCancellations)
      await this.database.migrate('delegation-cancel-barriers', 1, [
        {
          sql: `
      CREATE TABLE delegation_inbox_cancellations (
        tenant_id TEXT NOT NULL, order_key TEXT NOT NULL, requested_at INTEGER NOT NULL,
        PRIMARY KEY(tenant_id,order_key)
      );`,
          script: true
        }
      ]);
    // Restart-safe domain migration: the 'delegations' domain is shared with
    // the outbox (v2) and usage (v3) stores, and the driver REFUSES a
    // migrate() behind the recorded version
    // (`sqlite_domain_schema_newer_than_runtime`), so this v1 step must be
    // gated — an unconditional call throws on every boot after v3 has been
    // applied. `recorded === 1` still re-runs as the driver's
    // checksum-verifying no-op.
    const recorded = await this.database.query(
      'SELECT version FROM keeco_schema_versions WHERE domain=?',
      ['delegations']
    );
    const version = Number(recorded.rows[0]?.['version'] ?? 0);
    if (version <= DELEGATION_INBOX_SCHEMA_VERSION)
      await this.database.migrate('delegations', DELEGATION_INBOX_SCHEMA_VERSION, [
        { sql: DELEGATION_INBOX_SCHEMA_SQL, script: true }
      ]);
    await this.database.migrate('delegation-preparation', 1, [
      {
        sql: "ALTER TABLE delegation_inbox_orders ADD COLUMN preparation_waiting TEXT CHECK (preparation_waiting IS NULL OR preparation_waiting IN ('materials','tools'))"
      }
    ]);
  }

  private lockKey(tenantId: string): string {
    return `delegation-inbox:${tenantId}`;
  }

  private async selectOrder(tenantId: string, orderKey: string): Promise<Row | null> {
    const result = await this.database.query(
      `SELECT ${ORDER_COLUMNS} FROM delegation_inbox_orders
       WHERE tenant_id=? AND order_key=?`,
      [tenantId, orderKey]
    );
    return (result.rows[0] as Row | undefined) ?? null;
  }

  private async closedThrough(tenantId: string, initiatorScope: string): Promise<number> {
    const result = await this.database.query(
      `SELECT closed_through FROM delegation_inbox_watermarks
       WHERE tenant_id=? AND initiator_scope=?`,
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
    // R22: the watermark comparison and the row insert are only exact for
    // safe integers — non-canonical values are refused before any state is
    // read or written (deterministic garbage, never a durable row key).
    canonicalSeq(identity.initiatorSeq, 'identity.initiatorSeq');
    canonicalEpochMs(payload.hardDeadline, 'payload.hardDeadline');
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      const existing = await this.selectOrder(tenantId, identity.orderKey);
      if (existing) {
        // R01: same key + same digest replays the standing receipt; R07: a
        // divergent digest is a conflict, never a second execution.
        const outcome: ReceiveOrderOutcome =
          text(existing['order_digest']) === identity.orderDigest
            ? { outcome: 'replay', receipt: toReceipt(existing) }
            : { outcome: 'conflict', receipt: toReceipt(existing) };
        return outcome;
      }
      if (
        this.options?.captureUnknownCancellations &&
        (
          await this.database.query(
            'SELECT 1 FROM delegation_inbox_cancellations WHERE tenant_id=? AND order_key=?',
            [tenantId, identity.orderKey]
          )
        ).rows.length
      ) {
        await this.insertOrder(tenantId, identity, payload, 'cancel_barred', now, {});
        return {
          outcome: 'replay',
          receipt: toReceipt((await this.selectOrder(tenantId, identity.orderKey))!)
        };
      }
      // R18: the durable watermark rejects replayed windows even after the
      // order row itself has been collected — "no row found" never implies
      // "create one".
      const closed = await this.closedThrough(tenantId, identity.initiatorScope);
      if (identity.initiatorSeq <= closed) {
        return { outcome: 'rejected', reason: 'window_closed' };
      }
      // R13 队列满: a full UNRESOLVED queue pauses every fresh key — zero
      // durable trace (no row, no watermark), so the same key retries cleanly
      // once live work drains. The OFFSET existence probe scans at most cap
      // rows over the live partial index: a row at offset cap−1 exists ⇔ the
      // tenant already holds ≥ cap unresolved orders. Placed AFTER the
      // read-only watermark verdict (a terminal answer is free at full
      // capacity) and BEFORE every fresh-key write — at capacity this store
      // performs NO writes for a fresh key.
      if (this.maxLiveOrders !== undefined) {
        const probe = await this.database.query(
          `SELECT 1 FROM delegation_inbox_orders
           WHERE tenant_id=? AND state IN ('received','accepted','canceling')
           LIMIT 1 OFFSET ?`,
          [tenantId, this.maxLiveOrders - 1]
        );
        if (probe.rows.length > 0) return { outcome: 'paused', reason: 'queue_full' } as const;
      }
      // R06: hard deadline is checked BEFORE any durable acceptance.
      if (now.getTime() >= payload.hardDeadline) {
        await this.insertOrder(tenantId, identity, payload, 'rejected', now, {
          rejectReason: 'hard_deadline_passed'
        });
        return { outcome: 'rejected', reason: 'hard_deadline_passed' };
      }
      await this.insertOrder(tenantId, identity, payload, 'received', now, {});
      return { outcome: 'created' } as const;
    });
  }

  private async insertOrder(
    tenantId: string,
    identity: DelegationOrderIdentity,
    payload: DelegationOrderPayload,
    state: 'received' | 'rejected' | 'cancel_barred',
    now: Date,
    extra: { rejectReason?: string }
  ): Promise<void> {
    await this.database.query(
      `INSERT INTO delegation_inbox_orders
         (${ORDER_COLUMNS})
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
        extra.rejectReason ?? null,
        null,
        null,
        null,
        now.getTime(),
        now.getTime(),
        null
      ]
    );
  }

  async hasCancellation(tenantId: string, orderKey: string): Promise<boolean> {
    if (!this.options?.captureUnknownCancellations) return false;
    return (
      (
        await this.database.query(
          'SELECT 1 FROM delegation_inbox_cancellations WHERE tenant_id=? AND order_key=?',
          [tenantId, orderKey]
        )
      ).rows.length > 0
    );
  }

  async receiveCancel(
    tenantId: string,
    orderKey: string,
    now: Date,
    captureUnknown = false
  ): Promise<ReceiveCancelOutcome> {
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      const row = await this.selectOrder(tenantId, orderKey);
      if (!row) {
        if (!captureUnknown || !this.options?.captureUnknownCancellations)
          return { outcome: 'unknown_order' } as const;
        const existing = await this.database.query(
          'SELECT 1 FROM delegation_inbox_cancellations WHERE tenant_id=? AND order_key=?',
          [tenantId, orderKey]
        );
        if (!existing.rows.length) {
          const count = await this.database.query(
            'SELECT COUNT(*) AS count FROM delegation_inbox_cancellations WHERE tenant_id=?',
            [tenantId]
          );
          if (Number(count.rows[0]?.['count']) >= 4096)
            throw new Error('delegation_cancel_capacity');
          await this.database.query('INSERT INTO delegation_inbox_cancellations VALUES(?,?,?)', [
            tenantId,
            orderKey,
            now.getTime()
          ]);
        }
        return { outcome: 'cancel_pending' } as const;
      }
      const state = text(row['state']);
      // R17: cancel before accept bars the order — the accept CAS can then
      // never fire. Idempotent on repeat cancels.
      if (state === 'received' || state === 'cancel_barred') {
        await this.database.query(
          `UPDATE delegation_inbox_orders SET state='cancel_barred', updated_at=?
           WHERE tenant_id=? AND order_key=? AND state IN ('received','cancel_barred')`,
          [now.getTime(), tenantId, orderKey]
        );
        const barred = (await this.selectOrder(tenantId, orderKey))!;
        return { outcome: 'barred', receipt: toReceipt(barred) };
      }
      if (state === 'accepted' || state === 'canceling') {
        await this.database.query(
          `UPDATE delegation_inbox_orders SET state='canceling', updated_at=?
           WHERE tenant_id=? AND order_key=? AND state IN ('accepted','canceling')`,
          [now.getTime(), tenantId, orderKey]
        );
        const canceling = (await this.selectOrder(tenantId, orderKey))!;
        return { outcome: 'canceling', receipt: toReceipt(canceling) };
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
    // R22: the prior-row equality and the extended_deadline write compare and
    // store exact integers only — refuse non-canonical values up front.
    canonicalSeq(renewal.renewalSeq, 'renewal.renewalSeq');
    canonicalEpochMs(renewal.extendedDeadline, 'renewal.extendedDeadline');
    canonicalEpochMs(renewal.requestedAt, 'renewal.requestedAt');
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      const prior = await this.database.query(
        `SELECT extended_deadline FROM delegation_inbox_renewals
         WHERE tenant_id=? AND order_key=? AND renewal_seq=?`,
        [tenantId, orderKey, renewal.renewalSeq]
      );
      const existing = prior.rows[0] as Row | undefined;
      if (existing) {
        // Idempotent by (orderKey, renewalSeq): same deadline replays the
        // standing receipt, a divergent one conflicts (R07's rule).
        return num(existing['extended_deadline']) === renewal.extendedDeadline
          ? ({
              outcome: 'replay',
              receipt: toReceipt((await this.selectOrder(tenantId, orderKey))!)
            } as const)
          : ({
              outcome: 'conflict',
              receipt: toReceipt((await this.selectOrder(tenantId, orderKey))!)
            } as const);
      }
      const row = await this.selectOrder(tenantId, orderKey);
      if (!row) {
        return { outcome: 'rejected', reason: 'unknown_order', receipt: null } as const;
      }
      const state = text(row['state']);
      if (state !== 'received' && state !== 'accepted') {
        // Terminal / barred / revocation in flight: 撤销停止新动作 (R15).
        return {
          outcome: 'rejected',
          reason: 'terminal',
          receipt: toReceipt(row)
        } as const;
      }
      const current = num(row['hard_deadline']);
      if (now.getTime() >= current) {
        // The window already closed — a renewal cannot resurrect it (R06).
        return {
          outcome: 'rejected',
          reason: 'expired',
          receipt: toReceipt(row)
        } as const;
      }
      if (renewal.extendedDeadline <= current) {
        return {
          outcome: 'rejected',
          reason: 'not_earlier',
          receipt: toReceipt(row)
        } as const;
      }
      // Deadline move + audit row commit as ONE batch — a crash between
      // them would leave the window moved with no renewal fact, and the
      // replay would then mis-answer 'not_earlier'. The CAS conditions live
      // in the WHERE clause, so a deadline that moved under us (a
      // concurrent renewal won) fails here and re-converges.
      const statements: SessionSqlStatement[] = [
        {
          sql: `UPDATE delegation_inbox_orders SET hard_deadline=?, updated_at=?
             WHERE tenant_id=? AND order_key=? AND state IN ('received','accepted')
               AND hard_deadline=?`,
          params: [renewal.extendedDeadline, now.getTime(), tenantId, orderKey, current]
        },
        {
          sql: `INSERT INTO delegation_inbox_renewals
             (tenant_id, order_key, renewal_seq, extended_deadline, requested_at, applied_at)
           VALUES (?,?,?,?,?,?)`,
          params: [
            tenantId,
            orderKey,
            renewal.renewalSeq,
            renewal.extendedDeadline,
            renewal.requestedAt,
            now.getTime()
          ]
        }
      ];
      const batch = await this.database.transaction(statements);
      if (num(batch[0]?.changes) === 0) {
        const fresh = (await this.selectOrder(tenantId, orderKey))!;
        return {
          outcome: 'rejected',
          reason:
            num(fresh['hard_deadline']) >= renewal.extendedDeadline ? 'not_earlier' : 'expired',
          receipt: toReceipt(fresh)
        } as const;
      }
      return {
        outcome: 'applied',
        receipt: toReceipt((await this.selectOrder(tenantId, orderKey))!)
      } as const;
    });
  }

  async recordPreparationWaiting(
    tenantId: string,
    orderKey: string,
    reason: 'materials' | 'tools',
    now: Date
  ): Promise<void> {
    await this.database.query(
      "UPDATE delegation_inbox_orders SET preparation_waiting=?,updated_at=? WHERE tenant_id=? AND order_key=? AND state='received'",
      [reason, now.getTime(), tenantId, orderKey]
    );
  }

  async acceptOrder(
    tenantId: string,
    orderKey: string,
    runId: string,
    now: Date
  ): Promise<DelegationInboxOrderRecord | null> {
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      const result = await this.database.query(
        `UPDATE delegation_inbox_orders SET state='accepted', preparation_waiting=NULL, run_id=?, updated_at=?
         WHERE tenant_id=? AND order_key=? AND state='received'`,
        [runId, now.getTime(), tenantId, orderKey]
      );
      if (num(result.changes) === 0) return null;
      return toOrder((await this.selectOrder(tenantId, orderKey))!);
    });
  }

  async rejectOrder(
    tenantId: string,
    orderKey: string,
    reason: DelegationPostReceiveRejectReason,
    now: Date
  ): Promise<DelegationInboxOrderRecord | null> {
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      const result = await this.database.query(
        `UPDATE delegation_inbox_orders SET state='rejected', reject_reason=?, updated_at=?
         WHERE tenant_id=? AND order_key=? AND state='received'`,
        [reason, now.getTime(), tenantId, orderKey]
      );
      if (num(result.changes) === 0) return null;
      return toOrder((await this.selectOrder(tenantId, orderKey))!);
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
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      const result = await this.database.query(
        `UPDATE delegation_inbox_orders
         SET state=?, result_digest=?, result_retained_until=?, updated_at=?
         WHERE tenant_id=? AND order_key=? AND state IN ('accepted','canceling')`,
        [
          settlement.status,
          settlement.resultDigest,
          settlement.status === 'completed' ? settlement.retainedUntil : null,
          now.getTime(),
          tenantId,
          orderKey
        ]
      );
      if (num(result.changes) === 0) return null;
      return toOrder((await this.selectOrder(tenantId, orderKey))!);
    });
  }

  async expireResult(
    tenantId: string,
    orderKey: string,
    now: Date
  ): Promise<DelegationInboxReceipt | null> {
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      await this.database.query(
        `UPDATE delegation_inbox_orders SET state='result_expired', updated_at=?
         WHERE tenant_id=? AND order_key=? AND state='completed'
           AND result_retained_until IS NOT NULL AND result_retained_until <= ?`,
        [now.getTime(), tenantId, orderKey, now.getTime()]
      );
      const row = await this.selectOrder(tenantId, orderKey);
      return row ? toReceipt(row) : null;
    });
  }

  async getReceipt(tenantId: string, orderKey: string): Promise<DelegationInboxReceipt | null> {
    const row = await this.selectOrder(tenantId, orderKey);
    return row ? toReceipt(row) : null;
  }

  async getOrder(tenantId: string, orderKey: string): Promise<DelegationInboxOrderRecord | null> {
    const row = await this.selectOrder(tenantId, orderKey);
    return row ? toOrder(row) : null;
  }

  async scanRecoverable(
    limit: number,
    now: Date
  ): Promise<readonly { tenantId: string; order: DelegationInboxOrderRecord }[]> {
    // Crash windows: `received` with no run (crash between the durable
    // receive and the accept CAS) and `completed` past retention (expire
    // candidates). Both converge through the facade, never a silent path.
    const result = await this.database.query(
      `SELECT ${ORDER_COLUMNS} FROM delegation_inbox_orders
       WHERE (state='received')
          OR (state='completed' AND result_retained_until IS NOT NULL
              AND result_retained_until <= ?)
       ORDER BY received_at ASC, order_key ASC LIMIT ?`,
      [now.getTime(), limit]
    );
    return (result.rows as Row[]).map((row) => ({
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
    const result = await this.database.query(
      `SELECT ${ORDER_COLUMNS} FROM delegation_inbox_orders
       WHERE tenant_id=?
         AND ((state='received')
           OR (state='completed' AND result_retained_until IS NOT NULL
               AND result_retained_until <= ?))
       ORDER BY received_at ASC, order_key ASC LIMIT ?`,
      [tenantId, now.getTime(), limit]
    );
    return (result.rows as Row[]).map((row) => toOrder(row));
  }

  async listRecoveryTenants(limit: number, now: Date): Promise<readonly string[]> {
    if (!Number.isSafeInteger(limit) || limit <= 0) return [];
    // Crash-window tenants, oldest window first. GROUP BY collapses one
    // tenant's backlog to a single enumeration slot, so no tenant can push
    // another out of this bounded pass; cross-pass fairness is the caller's
    // loop, not a global oldest-first promise.
    const result = await this.database.query(
      `SELECT tenant_id FROM delegation_inbox_orders
       WHERE (state='received')
          OR (state='completed' AND result_retained_until IS NOT NULL
              AND result_retained_until <= ?)
       GROUP BY tenant_id
       ORDER BY MIN(received_at) ASC, tenant_id ASC LIMIT ?`,
      [now.getTime(), limit]
    );
    return (result.rows as Row[]).map((row) => text(row['tenant_id']));
  }

  async scanLive(tenantId: string, limit: number): Promise<readonly DelegationInboxOrderRecord[]> {
    const result = await this.database.query(
      `SELECT ${ORDER_COLUMNS} FROM delegation_inbox_orders
       WHERE tenant_id=? AND state IN ('accepted','canceling')
       ORDER BY received_at ASC, order_key ASC LIMIT ?`,
      [tenantId, limit]
    );
    return (result.rows as Row[]).map((row) => toOrder(row));
  }

  async findOrderByRun(
    tenantId: string,
    runId: string
  ): Promise<DelegationInboxOrderRecord | null> {
    // run_id is written only by the accept CAS (same key ⇒ same run; a
    // divergent run under a key is refused earlier), so duplicates are an
    // integrity anomaly — the deterministic tie-break keeps the read stable
    // for the R07 reconciliation instead of folding it.
    const result = await this.database.query(
      `SELECT ${ORDER_COLUMNS} FROM delegation_inbox_orders
       WHERE tenant_id=? AND run_id=?
       ORDER BY initiator_seq DESC, order_key DESC LIMIT 1`,
      [tenantId, runId]
    );
    return result.rows.length ? toOrder(result.rows[0] as Row) : null;
  }

  async collectRetained(tenantId: string, now: Date, limit: number): Promise<number> {
    return this.database.coordinate(this.lockKey(tenantId), async () => {
      const result = await this.database.query(
        `SELECT order_key, initiator_scope, initiator_seq FROM delegation_inbox_orders
         WHERE tenant_id=? AND state IN ('rejected','cancel_barred','completed','failed','result_expired')
           AND (result_retained_until IS NULL OR result_retained_until <= ?)
         ORDER BY received_at ASC LIMIT ?`,
        [tenantId, now.getTime(), limit]
      );
      const rows = result.rows as Row[];
      if (rows.length === 0) return 0;
      const statements: SessionSqlStatement[] = [];
      for (const row of rows) {
        // R18: advance the watermark FIRST — it survives the row, so a
        // replayed window stays rejected after collection. Monotonic only.
        statements.push({
          sql: `INSERT INTO delegation_inbox_watermarks (tenant_id, initiator_scope, closed_through)
                VALUES (?,?,?)
                ON CONFLICT (tenant_id, initiator_scope) DO UPDATE
                  SET closed_through = MAX(delegation_inbox_watermarks.closed_through, excluded.closed_through)`,
          params: [tenantId, text(row['initiator_scope']), num(row['initiator_seq'])]
        });
        statements.push({
          sql: `DELETE FROM delegation_inbox_orders WHERE tenant_id=? AND order_key=?`,
          params: [tenantId, text(row['order_key'])]
        });
      }
      await this.database.transaction(statements);
      return rows.length;
    });
  }
}
