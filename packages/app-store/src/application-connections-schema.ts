import type { SqliteStatement } from '@keeco/storage';

export const applicationConnectionTables = [
  `CREATE TABLE application_connections (
    id TEXT PRIMARY KEY,
    installation_id TEXT NOT NULL REFERENCES application_installations(id),
    connection_key TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK(revision>0), record_json TEXT NOT NULL,
    UNIQUE(installation_id,connection_key)
  )`
];
export const applicationConnectionSqliteSchema: SqliteStatement[] = [
  ...applicationConnectionTables.map((sql) => ({ sql })),
  {
    sql: `CREATE TRIGGER application_connection_identity_immutable
    BEFORE UPDATE OF id,installation_id,connection_key ON application_connections
    BEGIN SELECT RAISE(ABORT,'app_connection_identity_immutable'); END`
  }
];
