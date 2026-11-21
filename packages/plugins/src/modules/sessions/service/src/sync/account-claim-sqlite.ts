/**
 * Durable account-claim plans and receipts on the desktop's SQLite owner.
 * The plan is written before any step runs; each receipt is insert-once so a
 * crash forward-completes instead of repeating a side effect.
 */

import type { SessionSqlStatement, SessionSqlValue, SessionSqliteDatabase } from '../sqlite.js';
import { CLAIM_IN_FLIGHT_SCAN_LIMIT, claimIsUnfinished } from './account-claim.js';
import type {
  AccountClaimPlan,
  AccountClaimPlanStore,
  AccountClaimReceipt
} from './account-claim.js';

const text = (value: SessionSqlValue | undefined): string => String(value ?? '');

const parsePlan = (value: string): AccountClaimPlan => JSON.parse(value) as AccountClaimPlan;
const parseReceipt = (value: string): AccountClaimReceipt =>
  JSON.parse(value) as AccountClaimReceipt;

export class SqliteAccountClaimStore implements AccountClaimPlanStore {
  constructor(private readonly database: SessionSqliteDatabase) {}

  async initialize(): Promise<void> {
    const statements: SessionSqlStatement[] = [
      {
        sql: `CREATE TABLE IF NOT EXISTS account_claim_plans (
          plan_id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          digest TEXT NOT NULL,
          record TEXT NOT NULL CHECK (json_valid(record)),
          created_at INTEGER NOT NULL
        )`
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS account_claim_receipts (
          plan_id TEXT NOT NULL,
          step_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('applied','skipped','failed')),
          record TEXT NOT NULL CHECK (json_valid(record)),
          recorded_at INTEGER NOT NULL,
          PRIMARY KEY (plan_id, step_id)
        )`
      }
    ];
    await this.database.migrate('account-claim', 1, statements);
  }

  async create(plan: AccountClaimPlan): Promise<'created' | 'exists'> {
    const result = await this.database.transaction([
      {
        sql: `INSERT INTO account_claim_plans (plan_id,tenant_id,digest,record,created_at)
          VALUES (?,?,?,?,?)
          ON CONFLICT(plan_id) DO NOTHING`,
        params: [
          plan.planId,
          plan.tenantId,
          plan.digest,
          JSON.stringify(plan),
          Date.parse(plan.createdAt)
        ]
      }
    ]);
    return (result[0]?.changes ?? 0) > 0 ? 'created' : 'exists';
  }

  async read(planId: string): Promise<AccountClaimPlan | null> {
    const result = await this.database.query(
      'SELECT record FROM account_claim_plans WHERE plan_id=?',
      [planId]
    );
    const row = result.rows[0];
    return row ? parsePlan(text(row['record'])) : null;
  }

  /** Insert-once, except that a previously FAILED step may be retried. */
  async recordReceipt(receipt: AccountClaimReceipt): Promise<'recorded' | 'exists'> {
    const result = await this.database.transaction([
      {
        sql: `INSERT INTO account_claim_receipts (plan_id,step_id,status,record,recorded_at)
          VALUES (?,?,?,?,?)
          ON CONFLICT(plan_id,step_id) DO UPDATE SET
            status=excluded.status, record=excluded.record, recorded_at=excluded.recorded_at
          WHERE account_claim_receipts.status='failed'`,
        params: [
          receipt.planId,
          receipt.stepId,
          receipt.status,
          JSON.stringify(receipt),
          Date.parse(receipt.recordedAt)
        ]
      }
    ]);
    return (result[0]?.changes ?? 0) > 0 ? 'recorded' : 'exists';
  }

  async listReceipts(planId: string): Promise<AccountClaimReceipt[]> {
    const result = await this.database.query(
      'SELECT record FROM account_claim_receipts WHERE plan_id=? ORDER BY recorded_at, step_id',
      [planId]
    );
    return result.rows.map((row) => parseReceipt(text(row['record'])));
  }

  async plansForAccount(tenantId: string, accountId: string): Promise<AccountClaimPlan[]> {
    const result = await this.database.query(
      `SELECT record FROM account_claim_plans WHERE tenant_id=?
       AND (json_extract(record,'$.from.accountId')=? OR json_extract(record,'$.to.accountId')=?)
       ORDER BY created_at LIMIT 10001`,
      [tenantId, accountId, accountId]
    );
    if (result.rows.length > 10000) throw new Error('claim_recovery_overflow');
    return result.rows.map((row) => parsePlan(text(row['record'])));
  }

  /**
   * Read-only. The JSON prefilter is exact — the plan record carries
   * `from`/`to`, so another account's plans are never even parsed — and the
   * scan is bounded newest-first. A full page with nothing unfinished is
   * answered conservatively (`true`): the identity-claim view must not say
   * "idle" when older plans were not examined.
   */
  async claimInFlight(tenantId: string, accountId: string): Promise<boolean> {
    const result = await this.database.query(
      `SELECT record FROM account_claim_plans
       WHERE tenant_id=?
         AND (json_extract(record,'$.from.accountId')=? OR json_extract(record,'$.to.accountId')=?)
       ORDER BY created_at DESC LIMIT ?`,
      [tenantId, accountId, accountId, CLAIM_IN_FLIGHT_SCAN_LIMIT]
    );
    for (const row of result.rows) {
      const plan = parsePlan(text(row['record']));
      if (claimIsUnfinished(plan, await this.listReceipts(plan.planId))) return true;
    }
    return result.rows.length >= CLAIM_IN_FLIGHT_SCAN_LIMIT;
  }
}
