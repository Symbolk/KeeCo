-- 0267: WP12 step 1 — enterprise device registry (设备 overlay).
--
-- Paired interaction nodes (WP10, migration 0264) pair to ONE account: the
-- owner who issued the pairing code. That covers personal devices, but an
-- enterprise handing its members a pool of company computers (paired lab
-- machines, shared workstations) had no way to make those nodes usable by
-- every live member — pairing them N times, once per member account, is both
-- an operational burden and the wrong entitlement model. This table is the
-- DB-backed overlay: one row is one tenant-scoped, admin-registered node
-- ("enterprise device"). Membership stays the sole entitlement — discovery
-- joins the caller's LIVE account memberships, so leaving the tenant (or an
-- admin revoking the row) drops the device from the next resolution with no
-- cache to invalidate (A23: 个人资源保留，企业资源即时按策略失效).
--
-- Contrast with the attach registry (0266), deliberate: attach refs are
-- model-quoted bare aliases that resolve to a per-enterprise URL, so the
-- same ref active in two of the caller's enterprises is an honest ambiguity.
-- Device eligibility is a capability GRANT over a node identity — the same
-- node registered by two tenants grants twice (union), and discovery lists
-- both rows with their tenant names. Nothing ambiguous to refuse.
--
-- Cross-domain reference by value, no FK into identity_tenants or
-- interaction_node_credentials — the same convention as 0263/0264/0266:
-- identity and the pairing authority own those rows' lifecycles. A device
-- row NEVER modifies the node credential, its pairing account, or any
-- personal data (A23: eligibility is additive).
--
-- Uniqueness is PARTIAL (active rows only): a revoked row keeps its audit
-- history and a later re-registration of the same node inserts a fresh row.
CREATE TABLE interaction_enterprise_devices (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  -- Paired node identity (interaction_node_credentials.node_id by value).
  node_id text NOT NULL,
  -- Operator-facing label for the admin/discovery faces; not an alias the
  -- model resolves — nodes are addressed by node identity, not by label.
  label text,
  -- Authoritative account that registered the row (audit trail).
  created_by_account text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Soft revocation: an admin removing a device keeps the history row.
  revoked_at timestamptz
);

CREATE UNIQUE INDEX interaction_enterprise_devices_node_active
  ON interaction_enterprise_devices (tenant_id, node_id)
  WHERE revoked_at IS NULL;

-- The overlay resolution set is "active devices of the caller's tenants".
CREATE INDEX interaction_enterprise_devices_active
  ON interaction_enterprise_devices (tenant_id)
  WHERE revoked_at IS NULL;
