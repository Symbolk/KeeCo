import type { AppStoreDatabase as SqliteDatabase } from './portable-database.js';
import { SqliteOwnerError } from '@keeco/storage/driver';
import type { SqliteStatement } from '@keeco/storage';
import { AppStoreError } from './catalog.js';

/** Preserve the SQLite storage taxonomy; only a failed write predicate is a domain conflict. */
export async function writeAppStoreSqliteStatements(
  db: SqliteDatabase,
  statements: SqliteStatement[]
): Promise<void> {
  try {
    await db.transaction(statements);
  } catch (error) {
    if (error instanceof SqliteOwnerError && error.code === 'sqlite_compare_and_swap_failed')
      throw new AppStoreError('app_store_revision_conflict');
    throw error;
  }
}
