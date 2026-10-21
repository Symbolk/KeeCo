import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase } from '@keeco/storage';
import type { DataInvocation } from './contracts.js';
/** Conservative count admission complements gateway quota and usage settlement.
 * A reservation is never refunded on uncertain transport outcomes or restart. */
export class SqliteDataModelBudget {
  private constructor(
    private readonly db: SqliteDatabase,
    private readonly limits: { generation: number; embedding: number }
  ) {}
  static async open(db: SqliteDatabase, limits = { generation: 12, embedding: 64 }) {
    if (Object.values(limits).some((n) => !Number.isSafeInteger(n) || n < 1 || n > 100))
      throw new Error('data_budget_invalid');
    await db.migrate('data-model-budget', 1, [
      {
        sql: 'CREATE TABLE data_model_admissions(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,operation_id TEXT NOT NULL,kind TEXT NOT NULL)'
      }
    ]);
    return new SqliteDataModelBudget(db, { ...limits });
  }
  reserve(inv: DataInvocation, kind: 'generation' | 'embedding') {
    return this.db.coordinate(`data-budget:${inv.accountId}:${inv.operationId}`, async () => {
      inv.signal.throwIfAborted();
      const row = (
        await this.db.query(
          'SELECT count(*) AS count FROM data_model_admissions WHERE account_id=? AND operation_id=? AND kind=?',
          [inv.accountId, inv.operationId, kind]
        )
      ).rows[0]!;
      if (Number(row.count) >= this.limits[kind]) throw new Error('data_model_budget_exhausted');
      await this.db.transaction([
        {
          sql: 'INSERT INTO data_model_admissions VALUES(?,?,?,?)',
          params: [newEntityId(), inv.accountId, inv.operationId, kind]
        }
      ]);
    });
  }
}
