import { applicationHistorySqliteSchema } from './application-history-schema.js';
import { applicationConnectionSqliteSchema } from './application-connections-schema.js';
import type { AppStoreDatabase } from './portable-database.js';
import type { AppOwner } from '@keeco/contracts';
import type { AppCatalog } from './application-catalog.js';
import { sqliteApplicationDatabase } from './sqlite-application-catalog.js';
import { StoredAppInstallations } from './application-installations.js';
import { applicationInstallationSqliteSchema } from './application-installations-schema.js';
import { applicationPreparationSqliteSchema } from './application-preparation-schema.js';
import { applyDomainMigrations } from '@keeco/storage/driver';

export class SqliteAppInstallations extends StoredAppInstallations {
  override async useCommitGuards(
    owner: AppOwner,
    installationId: string,
    runtimeId: string,
    revisionId: string,
    controlRevision: number
  ) {
    return (
      await super.useCommitGuards(owner, installationId, runtimeId, revisionId, controlRevision)
    ).map((guard) => ({
      ...guard,
      sql: guard.sql.replaceAll('__APP_NOW_MS__', "CAST(unixepoch('subsec')*1000 AS INTEGER)")
    }));
  }
  static async open(db: AppStoreDatabase, catalog: AppCatalog): Promise<SqliteAppInstallations> {
    await applyDomainMigrations(db, 'application-installations', [
      { version: 1, statements: applicationInstallationSqliteSchema },
      { version: 2, statements: applicationPreparationSqliteSchema },
      { version: 3, statements: applicationConnectionSqliteSchema },
      { version: 4, statements: applicationHistorySqliteSchema }
    ]);
    return new SqliteAppInstallations(sqliteApplicationDatabase(db), catalog);
  }
}
