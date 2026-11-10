/**
 * EC-06b supplementary budget reconciliation (R21) — the INITIATOR-side
 * durable association ledger for a remote delegation's usage facts.
 *
 * R21: 预算保守结算后收到真实调用账单 — the adjustment is IDEMPOTENT under
 * the ORIGINAL association, and a settled conservative fact is never erased
 * by a later bill:
 *
 *  - Every usage fact is keyed by (tenant, usageKey). Recording the same
 *    key with the same association (order, budgetReference, kind, amount)
 *    replays; a divergent association CONFLICTS — never silently re-keyed
 *    (same discipline as orders, R07's rule at the ledger boundary).
 *  - `conservative` records (what the initiator settled on unknown usage —
 *    R04/R24's conservative settlement) and `actual` records (the real
 *    provider bill that arrives later) coexist forever: the adjustment is
 *    DERIVED (actual − settled), never a mutation of history. A settled
 *    budget therefore cannot erase the call-unknown / later-bill facts.
 *  - Amounts are integer minor units (cents). Floats never touch money.
 *
 * The quota/reservation ledger itself is A03's domain
 * (packages/quota/reservations) — this ledger records the DELEGATION
 * association facts the quota side consumes to adjust idempotently; no
 * cross-service transaction is assumed (delivery §2).
 *
 * DDL: THIS file is the sole writer of the 'delegations' SQLite domain's
 * v3 table `delegation_usage_records` (v1 inbox + v2 outbox precede it —
 * migrate applies one version at a time, initialize them in order).
 */
import type { SessionSqlValue, SessionSqliteDatabase } from './sqlite.js';
import { canonicalAmountCents } from './delegation-canonical-integers.js';

export const DELEGATION_USAGE_SCHEMA_VERSION = 3;

export const DELEGATION_USAGE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS delegation_usage_records (
  tenant_id TEXT NOT NULL,
  usage_key TEXT NOT NULL,
  order_key TEXT,
  budget_reference TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('conservative', 'actual')),
  amount_cents INTEGER NOT NULL,
  basis TEXT,
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, usage_key)
);
CREATE INDEX IF NOT EXISTS delegation_usage_records_reference
  ON delegation_usage_records (tenant_id, budget_reference);
`;

/** One durable usage fact under a delegation's budget association. */
export interface DelegationUsageRecord {
  readonly usageKey: string;
  readonly orderKey: string | null;
  readonly budgetReference: string;
  readonly kind: 'conservative' | 'actual';
  readonly amountCents: number;
  readonly basis: string | null;
  readonly recordedAt: number;
}

export type RecordUsageOutcome =
  | { outcome: 'recorded' }
  /** Same key + same association — the standing fact answers. */
  | { outcome: 'replay' }
  /** Same key + divergent association: integrity anomaly, surfaced (R07). */
  | { outcome: 'conflict' };

/** Derived adjustment view — history is never mutated to produce it. */
export interface DelegationUsageAdjustment {
  readonly budgetReference: string;
  readonly settledCents: number;
  readonly actualCents: number;
  /** actual − settled; positive = the bill exceeds what was settled. */
  readonly deltaCents: number;
  readonly conservativeCount: number;
  readonly actualCount: number;
}

export interface DelegationUsageStore {
  /** Fail-closed probe: the v3 table must exist (this domain's migration ran). */
  initialize(): Promise<void>;
  record(
    tenantId: string,
    input: {
      usageKey: string;
      orderKey: string | null;
      budgetReference: string;
      kind: 'conservative' | 'actual';
      amountCents: number;
      basis: string | null;
    },
    now: Date
  ): Promise<RecordUsageOutcome>;
  listByReference(
    tenantId: string,
    budgetReference: string
  ): Promise<readonly DelegationUsageRecord[]>;
  adjustmentFor(tenantId: string, budgetReference: string): Promise<DelegationUsageAdjustment>;
}

type Row = Record<string, SessionSqlValue>;
const num = (value: SessionSqlValue | undefined): number =>
  value === null || value === undefined ? 0 : Number(value);
const text = (value: SessionSqlValue | undefined): string => String(value ?? '');

function toRecord(row: Row): DelegationUsageRecord {
  return {
    usageKey: text(row['usage_key']),
    orderKey: row['order_key'] == null ? null : text(row['order_key']),
    budgetReference: text(row['budget_reference']),
    kind: text(row['kind']) as DelegationUsageRecord['kind'],
    amountCents: num(row['amount_cents']),
    basis: row['basis'] == null ? null : text(row['basis']),
    recordedAt: num(row['recorded_at'])
  };
}

export class SqliteDelegationUsageStore implements DelegationUsageStore {
  constructor(private readonly database: SessionSqliteDatabase) {}

  async initialize(): Promise<void> {
    const recorded = await this.database.query(
      'SELECT version FROM keeco_schema_versions WHERE domain=?',
      ['delegations']
    );
    const version = Number(recorded.rows[0]?.['version'] ?? 0);
    if (version <= DELEGATION_USAGE_SCHEMA_VERSION)
      await this.database.migrate('delegations', DELEGATION_USAGE_SCHEMA_VERSION, [
        { sql: DELEGATION_USAGE_SCHEMA_SQL, script: true }
      ]);
    if (version <= 4)
      await this.database.migrate('delegations', 4, [
        {
          sql: `CREATE TABLE delegation_unpriced_calls (
        tenant_id TEXT NOT NULL, usage_key TEXT NOT NULL, budget_reference TEXT NOT NULL,
        PRIMARY KEY (tenant_id, budget_reference, usage_key)
      )`,
          script: true
        }
      ]);
  }

  async markUnpriced(tenantId: string, reference: string, usageKey: string): Promise<void> {
    await this.database.query(
      'INSERT INTO delegation_unpriced_calls(tenant_id,budget_reference,usage_key) VALUES(?,?,?) ON CONFLICT DO NOTHING',
      [tenantId, reference, usageKey]
    );
  }

  /** A later receipt resolves the same attempt only under the original association. */
  async hasUnpricedCalls(tenantId: string, reference: string): Promise<boolean> {
    const result = await this.database.query(
      `SELECT 1 FROM delegation_unpriced_calls u WHERE u.tenant_id=? AND u.budget_reference=?
       AND NOT EXISTS (SELECT 1 FROM delegation_usage_records r WHERE r.tenant_id=u.tenant_id
         AND r.budget_reference=u.budget_reference AND r.usage_key=u.usage_key AND r.kind='actual') LIMIT 1`,
      [tenantId, reference]
    );
    return result.rows.length > 0;
  }

  async record(
    tenantId: string,
    input: {
      usageKey: string;
      orderKey: string | null;
      budgetReference: string;
      kind: 'conservative' | 'actual';
      amountCents: number;
      basis: string | null;
    },
    now: Date
  ): Promise<RecordUsageOutcome> {
    // R22: the replay-equality and the amount write are exact only for safe
    // integers — BIGINT columns stay inside ±2^53−1 by refusing here.
    canonicalAmountCents(input.amountCents, 'input.amountCents');
    return this.database.coordinate(`delegation-usage:${tenantId}`, async () => {
      const existing = await this.database.query(
        `SELECT * FROM delegation_usage_records WHERE tenant_id=? AND usage_key=?`,
        [tenantId, input.usageKey]
      );
      const row = existing.rows[0] as Row | undefined;
      if (row) {
        const same =
          text(row['order_key']) === (input.orderKey ?? '') &&
          text(row['budget_reference']) === input.budgetReference &&
          text(row['kind']) === input.kind &&
          num(row['amount_cents']) === input.amountCents;
        return same ? { outcome: 'replay' } : { outcome: 'conflict' };
      }
      await this.database.query(
        `INSERT INTO delegation_usage_records
           (tenant_id, usage_key, order_key, budget_reference, kind, amount_cents, basis, recorded_at)
         VALUES (?,?,?,?,?,?,?,?)`,
        [
          tenantId,
          input.usageKey,
          input.orderKey,
          input.budgetReference,
          input.kind,
          input.amountCents,
          input.basis,
          now.getTime()
        ]
      );
      return { outcome: 'recorded' };
    });
  }

  async listByReference(
    tenantId: string,
    budgetReference: string
  ): Promise<readonly DelegationUsageRecord[]> {
    const result = await this.database.query(
      `SELECT * FROM delegation_usage_records
       WHERE tenant_id=? AND budget_reference=?
       ORDER BY recorded_at ASC, usage_key ASC`,
      [tenantId, budgetReference]
    );
    return (result.rows as Row[]).map(toRecord);
  }

  async adjustmentFor(
    tenantId: string,
    budgetReference: string
  ): Promise<DelegationUsageAdjustment> {
    const result = await this.database.query(
      `SELECT kind, COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS total
       FROM delegation_usage_records
       WHERE tenant_id=? AND budget_reference=?
       GROUP BY kind`,
      [tenantId, budgetReference]
    );
    let settledCents = 0;
    let actualCents = 0;
    let conservativeCount = 0;
    let actualCount = 0;
    for (const row of result.rows as Row[]) {
      if (text(row['kind']) === 'conservative') {
        conservativeCount = num(row['n']);
        settledCents = num(row['total']);
      } else {
        actualCount = num(row['n']);
        actualCents = num(row['total']);
      }
    }
    return {
      budgetReference,
      settledCents,
      actualCents,
      deltaCents: actualCents - settledCents,
      conservativeCount,
      actualCount
    };
  }
}

/**
 * R21 facade over the usage ledger: the initiator's entry points for
 * conservative settlement and late bills. The conservative settlement of a
 * delegation is keyed `settle:{orderKey}` — idempotent per order, so a
 * re-converged settlement cannot double-record; late bills carry the
 * provider's usage key and are idempotent under the ORIGINAL association.
 */
export interface DelegationBudgetReconcilerOptions {
  readonly usage: DelegationUsageStore;
  readonly now?: () => Date;
}

export class DelegationBudgetReconciler {
  private readonly now: () => Date;

  constructor(private readonly options: DelegationBudgetReconcilerOptions) {
    this.now = options.now ?? (() => new Date());
  }

  /** Record what the initiator conservatively settled for one delegation
   *  (R04/R24: unknown usage settles conservatively; the reservation side
   *  is A03's quota domain — this records the association fact). */
  async settleConservatively(
    tenantId: string,
    input: { orderKey: string; budgetReference: string; amountCents: number; basis: string | null }
  ): Promise<RecordUsageOutcome> {
    return this.options.usage.record(
      tenantId,
      {
        usageKey: `settle:${input.orderKey}`,
        orderKey: input.orderKey,
        budgetReference: input.budgetReference,
        kind: 'conservative',
        amountCents: input.amountCents,
        basis: input.basis
      },
      this.now()
    );
  }

  /** Record a real usage bill that arrived after (or before) settlement —
   *  R21's "真实调用账单". Idempotent under the provider's usage key. */
  async recordActualBill(
    tenantId: string,
    input: {
      usageKey: string;
      budgetReference: string;
      amountCents: number;
      orderKey?: string | null;
      basis?: string | null;
    }
  ): Promise<RecordUsageOutcome> {
    return this.options.usage.record(
      tenantId,
      {
        usageKey: input.usageKey,
        orderKey: input.orderKey ?? null,
        budgetReference: input.budgetReference,
        kind: 'actual',
        amountCents: input.amountCents,
        basis: input.basis ?? null
      },
      this.now()
    );
  }

  /** The derived adjustment — settled and actual BOTH stay on record. */
  async adjustmentFor(
    tenantId: string,
    budgetReference: string
  ): Promise<DelegationUsageAdjustment> {
    return this.options.usage.adjustmentFor(tenantId, budgetReference);
  }

  async listByReference(
    tenantId: string,
    budgetReference: string
  ): Promise<readonly DelegationUsageRecord[]> {
    return this.options.usage.listByReference(tenantId, budgetReference);
  }
}
