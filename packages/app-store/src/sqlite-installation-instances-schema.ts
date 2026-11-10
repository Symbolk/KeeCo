import type { SqliteStatement } from '@keeco/storage';

/** Keep every original ID, JSON byte, ledger reference and container binding.
 * The old table-level unique constraint cannot be dropped in SQLite. */
export const appStoreInstallationInstancesSchema: SqliteStatement[] = [
  { sql: 'PRAGMA defer_foreign_keys=ON' },
  {
    sql: `CREATE TABLE store_installations_next (
    id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
    item_id TEXT NOT NULL REFERENCES store_items(id), control_revision INTEGER NOT NULL CHECK(control_revision>0),
    operation_id TEXT NOT NULL, record_json TEXT NOT NULL)`
  },
  { sql: 'INSERT INTO store_installations_next SELECT * FROM store_installations' },
  { sql: 'DROP TABLE store_installations' },
  { sql: 'ALTER TABLE store_installations_next RENAME TO store_installations' },
  {
    sql: 'CREATE INDEX store_installations_owner_item ON store_installations(owner_kind,owner_id,item_id)'
  },
  { sql: 'SELECT * FROM pragma_foreign_key_check', expectRows: 0 },
  { sql: 'PRAGMA defer_foreign_keys=OFF' }
];
