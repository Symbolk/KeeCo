import type { Pool, PoolClient } from 'pg';
import { MonthlyBudgetEngine } from './monthly-budget-engine.js';
import { PgBudgetStorage } from './monthly-budget-storage-pg.js';
export { billingPeriod, MonthlyBudgetError } from './monthly-budget-engine.js';
/** PostgreSQL construction compatibility; all budget rules live in the common engine. */
export class MonthlyBudgetService extends MonthlyBudgetEngine<PoolClient> {
  constructor(pool: Pool, now: () => Date = () => new Date()) {
    super(new PgBudgetStorage(pool), now);
  }
}
