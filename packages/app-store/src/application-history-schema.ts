import type { SqliteStatement } from '@keeco/storage';
export const applicationHistorySqliteSchema: SqliteStatement[] = [
  {
    sql: 'CREATE TABLE application_installation_history (id TEXT PRIMARY KEY, installation_id TEXT NOT NULL REFERENCES application_installations(id), record_json TEXT NOT NULL)'
  },
  {
    sql: 'CREATE INDEX application_installation_history_installation ON application_installation_history(installation_id,id)'
  },
  {
    sql: "CREATE TRIGGER application_installation_history_immutable BEFORE UPDATE ON application_installation_history BEGIN SELECT RAISE(ABORT,'app_installation_history_immutable'); END"
  }
];
