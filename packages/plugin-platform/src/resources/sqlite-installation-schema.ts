import type { SqliteStatement } from '@keeco/storage';

/** Separate domain: catalog migration 1 remains unchanged. */
export const appStoreInstallationSchema: SqliteStatement[] = [
  {
    sql: `CREATE TABLE store_install_plans (
    id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
    item_id TEXT NOT NULL REFERENCES store_items(id), record_json TEXT NOT NULL
  )`
  },
  {
    sql: `CREATE TABLE store_installations (
    id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
    item_id TEXT NOT NULL REFERENCES store_items(id), control_revision INTEGER NOT NULL CHECK(control_revision>0),
    operation_id TEXT NOT NULL, record_json TEXT NOT NULL,
    UNIQUE(owner_kind,owner_id,item_id)
  )`
  },
  {
    sql: `CREATE TABLE store_install_operations (
    id TEXT PRIMARY KEY, installation_id TEXT NOT NULL REFERENCES store_installations(id),
    owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
    plan_id TEXT REFERENCES store_install_plans(id),
    phase TEXT NOT NULL CHECK(phase IN ('pending','preparing','succeeded','failed','superseded')),
    control_revision INTEGER NOT NULL CHECK(control_revision>0), attempt INTEGER NOT NULL CHECK(attempt>=0),
    lease_until TEXT, record_json TEXT NOT NULL, event_id TEXT NOT NULL
  )`
  },
  { sql: `CREATE INDEX store_install_work ON store_install_operations(phase,lease_until)` },
  {
    sql: `CREATE TABLE store_install_operation_events (
    id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES store_install_operations(id),
    record_json TEXT NOT NULL
  )`
  },
  ...['INSERT', 'UPDATE'].map((action) => ({
    sql: `CREATE TRIGGER store_install_operation_${action.toLowerCase()} AFTER ${action} ON store_install_operations
      BEGIN INSERT INTO store_install_operation_events(id,operation_id,record_json)
        VALUES(NEW.event_id,NEW.id,NEW.record_json); END`
  })),
  {
    sql: `CREATE TABLE store_install_receipts (
    operation_id TEXT NOT NULL REFERENCES store_install_operations(id), attempt INTEGER NOT NULL,
    evidence_json TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(operation_id,attempt)
  )`
  },
  {
    sql: `CREATE TABLE store_install_revisions (
    id TEXT PRIMARY KEY, installation_id TEXT NOT NULL REFERENCES store_installations(id),
    plan_id TEXT NOT NULL REFERENCES store_install_plans(id), record_json TEXT NOT NULL
  )`
  },
  {
    sql: `CREATE TABLE store_install_commands (
    owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, idempotency_key TEXT NOT NULL,
    input_digest TEXT NOT NULL, operation_id TEXT NOT NULL REFERENCES store_install_operations(id), result_json TEXT NOT NULL,
    PRIMARY KEY(owner_kind,owner_id,idempotency_key)
  )`
  },
  ...[
    'store_install_plans',
    'store_install_revisions',
    'store_install_commands',
    'store_install_receipts',
    'store_install_operation_events'
  ].flatMap((table) => [
    {
      sql: `CREATE TRIGGER ${table}_immutable BEFORE UPDATE ON ${table}
      BEGIN SELECT RAISE(ABORT,'app_store_history_immutable'); END`
    },
    {
      sql: `CREATE TRIGGER ${table}_retained BEFORE DELETE ON ${table}
      BEGIN SELECT RAISE(ABORT,'app_store_history_retained'); END`
    }
  ])
];
