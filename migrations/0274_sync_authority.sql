-- EC-05 durable sync state on the cloud side (A03 request, A01 integration).
-- The DDL below is pinned verbatim to `SYNC_DDL` in
-- `tests/sync-pg-stores.pg.test.ts`; the PG adapters in
-- `packages/plugins/src/builtin/sessions/service/src/sync/{pg,handoff-pg,account-claim-pg}.ts`
-- read exactly these tables and never create schema at runtime.
CREATE TABLE sync_cursors (
  tenant_id TEXT NOT NULL,
  principal_type TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  resource_kind TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  checkpoint_id TEXT NOT NULL,
  cursor TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, principal_type, principal_id, resource_kind, resource_id, checkpoint_id)
);
CREATE TABLE sync_tombstones (
  tenant_id TEXT NOT NULL,
  resource_kind TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  version TEXT NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, resource_kind, resource_id)
);
CREATE INDEX sync_tombstones_expiry_idx ON sync_tombstones(tenant_id, resource_kind, expires_at);
CREATE TABLE sync_pending_ops (
  tenant_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  resource_kind TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('upsert','delete')),
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  authorization_generation TEXT,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('applied','rejected','superseded')),
  result JSONB,
  settled_at TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, request_key)
);
CREATE INDEX sync_pending_open_idx ON sync_pending_ops(tenant_id, settled_at, created_at);
CREATE TABLE sync_authorizations (
  tenant_id TEXT PRIMARY KEY,
  generation BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE sync_handoffs (
  transfer_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  resource_kind TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  source_node TEXT NOT NULL,
  target_node TEXT NOT NULL,
  phase TEXT NOT NULL,
  revision INTEGER NOT NULL,
  superseded_by TEXT,
  record JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sync_handoffs_resource_idx ON sync_handoffs(tenant_id, resource_kind, resource_id, created_at);
CREATE TABLE account_claim_plans (
  plan_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  record JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE account_claim_receipts (
  plan_id TEXT NOT NULL,
  step_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('applied','skipped','failed')),
  record JSONB NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (plan_id, step_id)
);
