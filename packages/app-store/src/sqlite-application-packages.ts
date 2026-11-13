import type { AppStoreDatabase } from './portable-database.js';
import { sqliteApplicationDatabase } from './sqlite-application-catalog.js';
import { StoredApplicationPackages } from './application-packages.js';
import { applicationPackagesSqliteSchema } from './application-packages-schema.js';

export class SqliteApplicationPackages extends StoredApplicationPackages {
  static async open(db: AppStoreDatabase): Promise<SqliteApplicationPackages> {
    await db.migrate('application-packages', 1, applicationPackagesSqliteSchema);
    return new SqliteApplicationPackages(sqliteApplicationDatabase(db));
  }
}
