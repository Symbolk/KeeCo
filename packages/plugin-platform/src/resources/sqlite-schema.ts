import type { SqliteStatement } from '@keeco/storage';

export const appStoreCatalogSchema: SqliteStatement[] = [
  {
    sql: `CREATE TABLE store_items (
    id TEXT PRIMARY KEY,
    owner_kind TEXT NOT NULL CHECK(owner_kind IN ('local-owner','account','enterprise')),
    owner_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('system-app','external-app','agent','skill','workflow','model','plugin')),
    name TEXT NOT NULL, summary TEXT NOT NULL, publisher_name TEXT NOT NULL,
    visibility TEXT NOT NULL CHECK(visibility IN ('public','owner')),
    created_at TEXT NOT NULL
  )`
  },
  { sql: 'CREATE INDEX store_items_owner ON store_items(owner_kind,owner_id,kind)' },
  {
    sql: `CREATE TABLE store_versions (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES store_items(id),
    label TEXT NOT NULL, artifact_digest TEXT NOT NULL, manifest_json TEXT NOT NULL,
    created_at TEXT NOT NULL, published_at TEXT, revoked_at TEXT,
    UNIQUE(item_id,label), UNIQUE(item_id,id)
  )`
  },
  {
    sql: `CREATE TABLE store_item_heads (
    item_id TEXT PRIMARY KEY REFERENCES store_items(id),
    version_id TEXT, revision INTEGER NOT NULL CHECK(revision>=0),
    FOREIGN KEY(item_id,version_id) REFERENCES store_versions(item_id,id)
  )`
  },
  {
    sql: `CREATE TRIGGER store_version_content_immutable
    BEFORE UPDATE OF id,item_id,label,artifact_digest,manifest_json,created_at ON store_versions
    BEGIN SELECT RAISE(ABORT,'app_store_version_immutable'); END`
  },
  {
    sql: `CREATE TRIGGER store_version_revocation_final
    BEFORE UPDATE OF revoked_at ON store_versions
    WHEN OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at
    BEGIN SELECT RAISE(ABORT,'app_store_version_revoked'); END`
  }
];
