/**
 * PostgreSQL twin of the EC-06b delegation usage ledger (R21). Same contract
 * and semantics as the SQLite twin — see delegation-usage.ts for the case
 * map (same key + same association replays, divergent association conflicts;
 * conservative and actual records coexist forever; the adjustment is
 * derived, never a mutation); only the durability substrate differs.
 *
 * DDL: runtime code never issues DDL against the shared schema — THIS file
 * EXPORTS DELEGATION_USAGE_PG_DDL for the 'delegations' PG migration (the
 * v3 table after the inbox/outbox constants; numbering pending A01, mailbox
 * request filed) and initialize() is a fail-closed existence probe.
 * Epoch-ms and amount columns are BIGINT (SQLite INTEGER is 64-bit; int4
 * would overflow cents aggregates at scale).
 *
 * Concurrency: record() runs as ONE transaction that first takes
 * `pg_advisory_xact_lock` on the same key family the SQLite twin
 * serializes on (`delegation-usage:<tenantId>`). The read-then-insert
 * replay check is only race-free under that lock — without it, two
 * concurrent bills under one usage_key could both see "no row" and the
 * PK would silently keep the first, answering the second 'recorded' for a
 * fact it did not write.
 */
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type {
  DelegationUsageAdjustment,
  DelegationUsageRecord,
  DelegationUsageStore,
  RecordUsageOutcome
} from './delegation-usage.js';
import { canonicalAmountCents, readCanonicalInteger } from './delegation-canonical-integers.js';

/** Hand this constant to the numbered 'delegations' PG migration after the
 *  inbox/outbox constants (A01 owns the file number; column set mirrors the
 *  SQLite v3 twin verbatim). */
export const DELEGATION_USAGE_PG_DDL = `
CREATE TABLE IF NOT EXISTS delegation_usage_records (
  tenant_id TEXT NOT NULL,
  usage_key TEXT NOT NULL,
  order_key TEXT,
  budget_reference TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('conservative', 'actual')),
  amount_cents BIGINT NOT NULL,
  basis TEXT,
  recorded_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, usage_key)
);
CREATE INDEX IF NOT EXISTS delegation_usage_records_reference
  ON delegation_usage_records (tenant_id, budget_reference);
`;

type Row = QueryResultRow;
// pg returns BIGINT as string and NULL as null — coerce like the SQLite twin.
// R22: BIGINT reads refuse out-of-range rows instead of rounding (see
// delegation-canonical-integers.ts; write-boundary validation keeps every
// protocol-written row lossless in the first place).
const num = (value: unknown): number =>
  value === null || value === undefined ? 0 : readCanonicalInteger(value, 'usage row');
const text = (value: unknown): string => String(value ?? '');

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

export class PgDelegationUsageStore implements DelegationUsageStore {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async initialize(): Promise<void> {
    const result = await this.pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema()
         AND table_name = 'delegation_usage_records'`
    );
    if (result.rows.length === 0) {
      throw new Error(
        "delegation usage PG table missing (delegation_usage_records) — the 'delegations' PG migration has not run"
      );
    }
  }

  private lockKey(tenantId: string): string {
    return `delegation-usage:${tenantId}`;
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
    // R22: refuse non-canonical amounts before the BIGINT write — the pg
    // round-trip is lossless only inside the safe range (twin discipline).
    canonicalAmountCents(input.amountCents, 'input.amountCents');
    return this.withTenantLock(tenantId, async (client) => {
      const existing = await client.query(
        `SELECT * FROM delegation_usage_records WHERE tenant_id=$1 AND usage_key=$2`,
        [tenantId, input.usageKey]
      );
      const row = existing.rows[0] as Row | undefined;
      if (row) {
        // Same association replays the standing fact; a divergent one is an
        // integrity anomaly (R07's rule at the ledger boundary) — basis is
        // deliberately NOT part of the identity, matching the SQLite twin.
        const same =
          text(row['order_key']) === (input.orderKey ?? '') &&
          text(row['budget_reference']) === input.budgetReference &&
          text(row['kind']) === input.kind &&
          num(row['amount_cents']) === input.amountCents;
        return same ? { outcome: 'replay' } : { outcome: 'conflict' };
      }
      await client.query(
        `INSERT INTO delegation_usage_records
           (tenant_id, usage_key, order_key, budget_reference, kind, amount_cents, basis, recorded_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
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
    const result = await this.pool.query(
      `SELECT * FROM delegation_usage_records
       WHERE tenant_id=$1 AND budget_reference=$2
       ORDER BY recorded_at ASC, usage_key ASC`,
      [tenantId, budgetReference]
    );
    return result.rows.map(toRecord);
  }

  async adjustmentFor(
    tenantId: string,
    budgetReference: string
  ): Promise<DelegationUsageAdjustment> {
    const result = await this.pool.query(
      `SELECT kind, COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS total
       FROM delegation_usage_records
       WHERE tenant_id=$1 AND budget_reference=$2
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
