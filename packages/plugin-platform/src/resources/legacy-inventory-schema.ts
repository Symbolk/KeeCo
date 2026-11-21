import type { SqliteStatement } from '@keeco/storage';

export const appStoreLegacySchema: SqliteStatement[] = [
  {
    sql: `CREATE TABLE store_legacy_migrations (
    id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, item_id TEXT NOT NULL REFERENCES store_items(id),
    source_identity TEXT NOT NULL, source_key TEXT NOT NULL, cutoff TEXT NOT NULL,
    facts_json TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('none','retained','managed')),
    managed_installation_id TEXT, managed_control_revision INTEGER,
    UNIQUE(owner_kind,owner_id,item_id))`
  },
  {
    sql: `CREATE TABLE store_legacy_migration_events (
    id TEXT PRIMARY KEY, migration_id TEXT NOT NULL REFERENCES store_legacy_migrations(id),
    phase TEXT NOT NULL, installation_id TEXT, control_revision INTEGER, created_at TEXT NOT NULL)`
  },
  {
    sql: `CREATE TRIGGER store_legacy_facts_immutable BEFORE UPDATE OF id,owner_kind,owner_id,item_id,source_identity,source_key,cutoff,facts_json ON store_legacy_migrations BEGIN SELECT RAISE(ABORT,'app_store_history_immutable'); END`
  },
  {
    sql: `CREATE TRIGGER store_legacy_managed_final BEFORE UPDATE OF phase ON store_legacy_migrations WHEN OLD.phase='managed' AND NEW.phase<>'managed' BEGIN SELECT RAISE(ABORT,'app_store_history_immutable'); END`
  },
  ...['UPDATE', 'DELETE'].map((operation) => ({
    sql: `CREATE TRIGGER store_legacy_event_${operation.toLowerCase()} BEFORE ${operation} ON store_legacy_migration_events BEGIN SELECT RAISE(ABORT,'app_store_history_immutable'); END`
  }))
];
