import type { SqliteStatement } from '@keeco/storage';

/**
 * Guard triggers for the app-store catalog version table. They must run
 * *after* the `store_*` → `plugin_resource_*` rename in the plugin-resources
 * domain, so they reference the post-rename table name.
 *
 * The v1 SQLite catalog guarded a version's immutable content and terminal
 * revocation but not the two PG guards that keep a published version published
 * and prevent deleting version rows. These triggers restore parity with
 * migrations/0356_app_store.sql so "a published version cannot be unpublished
 * or deleted" holds on the SQLite/desktop host too.
 *
 * A database created by an earlier build already renamed `store_versions` in
 * its v1. Referencing the old name here would fail with
 * `no such table: main.store_versions` when that database upgrades.
 */
export const appStoreCatalogGuardSchema: SqliteStatement[] = [
  {
    sql: `CREATE TRIGGER plugin_resource_version_published_immutable
    BEFORE UPDATE OF published_at ON plugin_resource_versions
    WHEN OLD.published_at IS NOT NULL AND NEW.published_at IS NOT OLD.published_at
    BEGIN SELECT RAISE(ABORT,'app_store_version_immutable'); END`
  },
  {
    sql: `CREATE TRIGGER plugin_resource_version_retained
    BEFORE DELETE ON plugin_resource_versions
    BEGIN SELECT RAISE(ABORT,'app_store_history_immutable'); END`
  }
];
