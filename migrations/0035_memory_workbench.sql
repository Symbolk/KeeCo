-- P16 batch 5: memory workbench persistence, a port of the legacy migration
-- 0365_memory_workbench_persistence.sql.
-- Platform rule: no cross-table foreign keys in the new system, so the legacy
-- REFERENCES tenants(id)/users(id)/memory_workbench_items(...) clauses are
-- intentionally dropped (same convention as 0031_memory_stores.sql).

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

-- content carries the item document with the legacy Go field names
-- (capitalized: Title/Summary/RawMarkdown/...), so migrated rows and the
-- keyword-search projection keep working; the bookkeeping columns stay
-- authoritative.
CREATE TABLE IF NOT EXISTS memory_workbench_items (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  item_id text NOT NULL,
  content jsonb NOT NULL,
  content_digest text NOT NULL,
  import_batch_id text NOT NULL,
  revision bigint NOT NULL CHECK (revision > 0),
  plugin_status text NOT NULL CHECK (plugin_status IN ('none','pending','synced','error','unknown')),
  latest_push jsonb,
  source text NOT NULL,
  kind text NOT NULL,
  occurred_at timestamptz,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id,user_id,item_id)
);
CREATE INDEX IF NOT EXISTS memory_workbench_items_scope_time_idx
  ON memory_workbench_items(tenant_id,user_id,occurred_at DESC NULLS LAST,item_id);
CREATE INDEX IF NOT EXISTS memory_workbench_items_scope_filter_idx
  ON memory_workbench_items(tenant_id,user_id,source,kind,plugin_status);

CREATE TABLE IF NOT EXISTS memory_workbench_push_attempts (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  item_id text NOT NULL,
  plugin_id text NOT NULL,
  attempt_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','synced','unknown')),
  result jsonb NOT NULL,
  PRIMARY KEY (tenant_id,user_id,item_id,plugin_id),
  UNIQUE (tenant_id,user_id,attempt_id)
);

COMMIT;
