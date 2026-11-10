-- 0266: WP12 step 1 — enterprise attach endpoint registry.
--
-- The §10.3 attach path resolves refs against host config only, so an
-- enterprise could not hand its members a browser profile (a CDP endpoint on
-- a company host) without an operator editing YAML. This table is the
-- DB-backed overlay: one row is one tenant-scoped, admin-registered endpoint
-- ("enterprise profile"). Membership stays the sole entitlement — the
-- resolver joins the caller's LIVE account memberships at every browser.open,
-- so leaving the tenant (or an admin revoking the row) drops the endpoint
-- from the next resolution with no cache to invalidate (A23: 个人资源保留，
-- 企业资源即时按策略失效).
--
-- Cross-domain reference by value, no FK into identity_tenants — the same
-- convention as interaction_resources.owner_account_id and the pairing
-- tables (0263/0264): identity owns those rows' lifecycle.
--
-- Uniqueness is PARTIAL (active rows only): a revoked row keeps its audit
-- history and a later re-registration of the same ref inserts a fresh row.
CREATE TABLE interaction_enterprise_attach_endpoints (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  -- Model-quotable alias; same shape as the config refs (§10.3).
  ref text NOT NULL,
  -- CDP/ws or http(s) URL; resolved SERVER-side only, never client-supplied.
  url text NOT NULL,
  -- Authoritative account that registered the row (audit trail).
  created_by_account text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Soft revocation: an admin removing an endpoint keeps the history row.
  revoked_at timestamptz
);

CREATE UNIQUE INDEX interaction_enterprise_attach_ref_active
  ON interaction_enterprise_attach_endpoints (tenant_id, ref)
  WHERE revoked_at IS NULL;

-- The overlay resolution set is "active endpoints of the caller's tenants".
CREATE INDEX interaction_enterprise_attach_active
  ON interaction_enterprise_attach_endpoints (tenant_id)
  WHERE revoked_at IS NULL;
