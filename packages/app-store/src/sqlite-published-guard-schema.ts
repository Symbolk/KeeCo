import type { SqliteStatement } from '@keeco/storage';

/**
 * v2 of the app-store catalog schema. The v1 SQLite schema guarded the
 * version's immutable content and terminal revocation, but not the PG guards
 * that keep a published version published and prevent deleting version rows.
 * These two triggers restore parity with migrations/0356_app_store.sql so the
 * "a published version cannot be unpublished or deleted" invariant holds on
 * the SQLite/desktop host too.
 */
export const appStoreCatalogGuardSchema: SqliteStatement[] = [
  {
    sql: `CREATE TRIGGER store_version_published_immutable
    BEFORE UPDATE OF published_at ON store_versions
    WHEN OLD.published_at IS NOT NULL AND NEW.published_at IS NOT OLD.published_at
    BEGIN SELECT RAISE(ABORT,'app_store_version_immutable'); END`
  },
  {
    sql: `CREATE TRIGGER store_version_retained
    BEFORE DELETE ON store_versions
    BEGIN SELECT RAISE(ABORT,'app_store_history_immutable'); END`
  }
];
