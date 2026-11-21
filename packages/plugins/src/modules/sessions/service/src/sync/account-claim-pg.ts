/**
 * Durable account-claim plans and receipts on the cloud PG owner (S24 parity
 * with `account-claim-sqlite.ts`). Same contract: the plan is written before
 * any step runs, and a receipt is insert-once except that a previously FAILED
 * step may be retried, so a crash forward-completes instead of repeating a
 * side effect.
 *
 * Tables come from the numbered migration requested in the A03 mailbox; this
 * store never creates schema at runtime.
 */

import type { Pool } from 'pg';
import { canonicalJson } from '../canonical-json.js';
import { CLAIM_IN_FLIGHT_SCAN_LIMIT, claimIsUnfinished } from './account-claim.js';
import type {
  AccountClaimPlan,
  AccountClaimPlanStore,
  AccountClaimReceipt
} from './account-claim.js';

/** jsonb arrives as an object or (older drivers/settings) as a string. */
const recordOf = (value: unknown): unknown =>
  typeof value === 'string' ? JSON.parse(value) : value;

const parsePlan = (value: unknown): AccountClaimPlan => recordOf(value) as AccountClaimPlan;
const parseReceipt = (value: unknown): AccountClaimReceipt =>
  recordOf(value) as AccountClaimReceipt;

export class PgAccountClaimStore implements AccountClaimPlanStore {
  constructor(private readonly pool: Pool) {}

  async create(plan: AccountClaimPlan): Promise<'created' | 'exists'> {
    const result = await this.pool.query(
      `INSERT INTO account_claim_plans (plan_id,tenant_id,digest,record,created_at)
        VALUES ($1,$2,$3,$4::jsonb,$5)
        ON CONFLICT (plan_id) DO NOTHING`,
      [plan.planId, plan.tenantId, plan.digest, canonicalJson(plan), plan.createdAt]
    );
    return (result.rowCount ?? 0) > 0 ? 'created' : 'exists';
  }

  async read(planId: string): Promise<AccountClaimPlan | null> {
    const result = await this.pool.query<{ record: unknown }>(
      'SELECT record FROM account_claim_plans WHERE plan_id=$1',
      [planId]
    );
    const row = result.rows[0];
    return row ? parsePlan(row.record) : null;
  }

  /** Insert-once, except that a previously FAILED step may be retried. */
  async recordReceipt(receipt: AccountClaimReceipt): Promise<'recorded' | 'exists'> {
    const result = await this.pool.query(
      `INSERT INTO account_claim_receipts (plan_id,step_id,status,record,recorded_at)
        VALUES ($1,$2,$3,$4::jsonb,$5)
        ON CONFLICT (plan_id,step_id) DO UPDATE SET
          status=excluded.status, record=excluded.record, recorded_at=excluded.recorded_at
        WHERE account_claim_receipts.status='failed'`,
      [receipt.planId, receipt.stepId, receipt.status, canonicalJson(receipt), receipt.recordedAt]
    );
    return (result.rowCount ?? 0) > 0 ? 'recorded' : 'exists';
  }

  async listReceipts(planId: string): Promise<AccountClaimReceipt[]> {
    const result = await this.pool.query<{ record: unknown }>(
      'SELECT record FROM account_claim_receipts WHERE plan_id=$1 ORDER BY recorded_at, step_id',
      [planId]
    );
    return result.rows.map((row) => parseReceipt(row.record));
  }

  /**
   * Read-only twin of the SQLite implementation: same exact JSON prefilter
   * (`from`/`to` account id), same bounded newest-first scan, same
   * conservative `true` when a full page held nothing unfinished.
   */
  async claimInFlight(tenantId: string, accountId: string): Promise<boolean> {
    const result = await this.pool.query<{ record: unknown }>(
      `SELECT record FROM account_claim_plans
        WHERE tenant_id=$1
          AND (record->'from'->>'accountId'=$2 OR record->'to'->>'accountId'=$2)
        ORDER BY created_at DESC LIMIT $3`,
      [tenantId, accountId, CLAIM_IN_FLIGHT_SCAN_LIMIT]
    );
    for (const row of result.rows) {
      const plan = parsePlan(row.record);
      if (claimIsUnfinished(plan, await this.listReceipts(plan.planId))) return true;
    }
    return result.rows.length >= CLAIM_IN_FLIGHT_SCAN_LIMIT;
  }
}
