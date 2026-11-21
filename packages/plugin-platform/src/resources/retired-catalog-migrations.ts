import { applyDomainMigrations } from '@keeco/storage/driver';
import type { AppStoreDatabase } from './portable-database.js';
import { applicationCatalogSqliteSchema } from './application-catalog-schema.js';
import { applicationManifestSqliteSchema } from './application-manifest-schema.js';
// Historical withdrawal migrations apply only to an existing catalog.
export async function withdrawArchivedApplications(db: AppStoreDatabase) {
  if (
    !(await db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='applications'")).rows
      .length
  )
    return;
  const revokeVersions = {
    sql: `UPDATE application_versions SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE revoked_at IS NULL AND app_id IN
          (SELECT id FROM applications WHERE app_key='keeco.http-service')`
  };
  const withdrawHead = {
    sql: `UPDATE application_heads SET version_id=NULL, revision=revision+1
          WHERE version_id IS NOT NULL AND app_id IN
          (SELECT id FROM applications WHERE app_key='keeco.http-service')`
  };
  const domain = 'application-catalog';
  const recorded = await db.query(
    'SELECT checksum FROM keeco_domain_migrations WHERE domain=? AND version=3',
    [domain]
  );
  // Some hosts applied a v3 that also revoked versions. Preserve their checksum.
  const combined =
    recorded.rows[0]?.['checksum'] ===
    '24271b9f08d99f31d24fa07ca88c0847b9bda22874a0b0854cd88ad8c16a0c83';
  await applyDomainMigrations(db, domain, [
    { version: 1, statements: applicationCatalogSqliteSchema },
    { version: 2, statements: applicationManifestSqliteSchema },
    {
      version: 3,
      statements: combined ? [revokeVersions, withdrawHead] : [withdrawHead]
    },
    {
      version: 4,
      statements: [
        {
          sql: `UPDATE application_heads SET version_id=NULL,revision=revision+1
            WHERE version_id IS NOT NULL AND app_id IN
            (SELECT id FROM applications WHERE app_key='keeco.feishu')`
        }
      ]
    },
    { version: 5, statements: [revokeVersions] }
  ]);
}
