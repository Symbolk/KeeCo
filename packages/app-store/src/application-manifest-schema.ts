import type { SqliteStatement } from '@keeco/storage';

export const applicationManifestSqliteSchema: SqliteStatement[] = [
  { sql: 'ALTER TABLE application_versions ADD COLUMN app_yaml TEXT' },
  {
    sql: `CREATE TRIGGER application_manifest_required BEFORE INSERT ON application_versions
    WHEN NEW.app_yaml IS NULL OR length(NEW.app_yaml)=0
    BEGIN SELECT RAISE(ABORT,'app_manifest_required'); END`
  },
  {
    sql: `CREATE TRIGGER application_manifest_immutable BEFORE UPDATE OF app_yaml ON application_versions
    BEGIN SELECT RAISE(ABORT,'app_manifest_immutable'); END`
  }
];
