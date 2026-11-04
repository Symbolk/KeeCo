import type { SqliteStatement } from '@keeco/storage';

/** Forward-only expansion; the original catalog migration and every published row stay intact. */
export const appStoreOsKindSchema: SqliteStatement[] = [
  { sql: 'PRAGMA defer_foreign_keys=ON' },
  {
    sql: `CREATE TABLE store_items_next (
      id TEXT PRIMARY KEY,
      owner_kind TEXT NOT NULL CHECK(owner_kind IN ('local-owner','account','enterprise')),
      owner_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('system-app','os-app','external-app','agent','skill','workflow','model','plugin')),
      name TEXT NOT NULL, summary TEXT NOT NULL, publisher_name TEXT NOT NULL,
      visibility TEXT NOT NULL CHECK(visibility IN ('public','owner')),
      created_at TEXT NOT NULL
    )`
  },
  { sql: 'INSERT INTO store_items_next SELECT * FROM store_items' },
  { sql: 'DROP TABLE store_items' },
  { sql: 'ALTER TABLE store_items_next RENAME TO store_items' },
  { sql: 'CREATE INDEX store_items_owner ON store_items(owner_kind,owner_id,kind)' },
  { sql: 'SELECT * FROM pragma_foreign_key_check', expectRows: 0 },
  // The rebuilt parent is now verified; clear deferred DROP bookkeeping only after the check.
  { sql: 'PRAGMA defer_foreign_keys=OFF' }
];
