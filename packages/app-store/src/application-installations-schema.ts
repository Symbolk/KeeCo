import type { SqliteStatement } from '@keeco/storage';

export const applicationInstallationSqliteSchema: SqliteStatement[] = [
  {
    sql: `CREATE TABLE application_installations (
    id TEXT PRIMARY KEY, app_id TEXT NOT NULL REFERENCES applications(id),
    owner_kind TEXT NOT NULL CHECK(owner_kind IN ('local-owner','account','enterprise')),
    owner_id TEXT NOT NULL, request_key TEXT NOT NULL, request_json TEXT NOT NULL,
    control_revision INTEGER NOT NULL CHECK(control_revision>0), record_json TEXT NOT NULL,
    UNIQUE(owner_kind,owner_id,request_key), UNIQUE(id,app_id)
  )`
  },
  {
    sql: `CREATE TRIGGER application_installation_identity_immutable
    BEFORE UPDATE OF id,app_id,owner_kind,owner_id,request_key,request_json ON application_installations
    BEGIN SELECT RAISE(ABORT,'app_installation_identity_immutable'); END`
  }
];
