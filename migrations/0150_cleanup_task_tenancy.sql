-- R10.2 (handoff §27.3): trusted tenancy for cleanup tasks.
-- `plugin_cleanup_tasks` recorded release failures with only owner_id and a
-- resource_key string, so the lifecycle-status cleanup query could not filter
-- by tenant — it previously returned EVERY tenant's cleanup rows to any
-- caller. This migration adds the trusted association columns written at
-- record time from durable context (the installation row / the operation's
-- installation), never parsed back out of resource_key at read time.
--
-- Backfill policy: existing rows keep tenant_id NULL and therefore stay
-- invisible to tenant-scoped queries — guessing their tenancy from the
-- resource_key prefix is exactly what the spec forbids. They remain visible
-- only through the platform-visibility scope (tenant_id IS NULL).
--
-- Written during development; NOT executed against any real database until
-- the unified verification phase (§0.2, §13.3.8).

ALTER TABLE plugin_cleanup_tasks
  ADD COLUMN IF NOT EXISTS tenant_id TEXT,
  ADD COLUMN IF NOT EXISTS installation_id TEXT;

-- Tenant-scoped pending lookup: one partial index serves the lifecycle
-- status projection's WHERE tenant_id = $1 AND completed_at IS NULL.
CREATE INDEX IF NOT EXISTS plugin_cleanup_tasks_tenant_pending
  ON plugin_cleanup_tasks (tenant_id, next_attempt_at)
  WHERE completed_at IS NULL AND tenant_id IS NOT NULL;

-- Platform-scope pending lookup for the separately authorized surface.
CREATE INDEX IF NOT EXISTS plugin_cleanup_tasks_platform_pending
  ON plugin_cleanup_tasks (next_attempt_at)
  WHERE completed_at IS NULL AND tenant_id IS NULL;
