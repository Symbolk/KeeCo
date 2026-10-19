-- EC-05 pending-intent principal binding (A03 request, A01 integration).
-- A05 §4.3(c) ruling: a claim's supersede-intent must bind to its source
-- principal — `sync_pending_ops` stored only (tenant_id, request_key), so a
-- claim could supersede a whole tenant's open intents and erase the
-- surviving party's offline writes along with the replaced identity's.
-- The columns are nullable: intents written before this ruling (and
-- principal-less flows) keep the previous behavior — a NULL principal
-- matches only NULL-filtered reads, never a bound principal's settlement.
-- Mirrors the `sync` v2 SQLite ALTER in A03's sync domain and the
-- throwaway-schema DDL pinned in tests/sync-pg-stores.pg.test.ts and
-- tests/sync-transport-cloud.pg.test.ts (same column names/positions).
ALTER TABLE sync_pending_ops ADD COLUMN principal_type TEXT;
ALTER TABLE sync_pending_ops ADD COLUMN principal_id TEXT;
