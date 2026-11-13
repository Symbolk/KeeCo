import { SqliteOwnerError, applyDomainMigrations } from '@keeco/storage/driver';
import type { AppStoreDatabase } from './portable-database.js';
import { applicationCatalogSqliteSchema } from './application-catalog-schema.js';
import { applicationManifestSqliteSchema } from './application-manifest-schema.js';
import {
  ApplicationError,
  StoredAppCatalog,
  type ApplicationDatabase
} from './application-catalog.js';

export function sqliteApplicationDatabase(db: AppStoreDatabase): ApplicationDatabase {
  return {
    read: async (sql, params) => (await db.query(sql, params)).rows,
    coordinate: (work) => db.coordinate('application-catalog', work),
    withCommitGuard: (guards, work) => {
      if (!db.withCommitGuard) throw new ApplicationError('app_unavailable');
      return db.withCommitGuard(
        guards.map((guard) => ({
          ...guard,
          sql: guard.sql.replaceAll('__APP_NOW_MS__', "CAST(unixepoch('subsec')*1000 AS INTEGER)")
        })),
        work
      );
    },
    async write(statements) {
      try {
        await db.transaction(statements);
      } catch (error) {
        if (error instanceof SqliteOwnerError && error.code === 'sqlite_compare_and_swap_failed')
          throw new ApplicationError('app_conflict');
        throw error;
      }
    }
  };
}

export class SqliteAppCatalog extends StoredAppCatalog {
  static async open(db: AppStoreDatabase): Promise<SqliteAppCatalog> {
    await applyDomainMigrations(db, 'application-catalog', [
      { version: 1, statements: applicationCatalogSqliteSchema },
      { version: 2, statements: applicationManifestSqliteSchema }
    ]);
    return new SqliteAppCatalog(sqliteApplicationDatabase(db));
  }
}
