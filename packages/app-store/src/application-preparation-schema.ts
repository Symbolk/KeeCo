import type { SqliteStatement } from '@keeco/storage';

export const applicationPreparationTables = [
  `CREATE TABLE application_preparation_leases (
    installation_id TEXT PRIMARY KEY REFERENCES application_installations(id),
    id TEXT NOT NULL UNIQUE, runtime_id TEXT NOT NULL,
    control_revision INTEGER NOT NULL CHECK(control_revision>0), expires_at BIGINT NOT NULL
  )`,
  `CREATE TABLE application_prepared_revisions (
    id TEXT PRIMARY KEY, installation_id TEXT NOT NULL REFERENCES application_installations(id),
    version_id TEXT NOT NULL REFERENCES application_versions(id), record_json TEXT NOT NULL
  )`
];
export const applicationPreparationSqliteSchema: SqliteStatement[] = [
  ...applicationPreparationTables.map((sql) => ({ sql })),
  {
    sql: `CREATE TRIGGER application_prepared_revision_immutable BEFORE UPDATE ON application_prepared_revisions
    BEGIN SELECT RAISE(ABORT,'app_prepared_revision_immutable'); END`
  }
];
