import type { Pool } from 'pg';
import { pgTransaction } from '@keeco/storage';
import { AppStoreError } from './catalog.js';

/** App Store write predicates execute on the same borrowed transaction client. */
export interface AppStorePgStatement {
  sql: string;
  params?: (string | number | null)[];
  expectRows?: number;
}
export async function writeAppStoreStatements(
  pool: Pool,
  statements: AppStorePgStatement[]
): Promise<void> {
  await pgTransaction(pool, async (client) => {
    for (const statement of statements) {
      const result = await client.query(statement.sql, statement.params);
      if (statement.expectRows !== undefined && result.rowCount !== statement.expectRows)
        throw new AppStoreError('app_store_revision_conflict');
    }
  });
}
