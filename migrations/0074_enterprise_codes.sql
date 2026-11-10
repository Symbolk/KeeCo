-- 0074: Enterprise codes (identity/RBAC target design D8 — the ToB entry).
--
-- An enterprise code is a revocable invitation credential bound to ONE
-- organization tenant: issuable/revocable by the organization's tenant_admin
-- (or platform operations), optionally expiring, every redemption audited.
-- Redemption creates an 'invited' identity row inside the organization
-- tenant (D10 per-tenant topology unchanged; the personal space is kept).
-- Leaked codes are revoked and re-issued — no data migration is involved.

CREATE TABLE IF NOT EXISTS enterprise_codes (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  tenant_id text NOT NULL REFERENCES identity_tenants (id),
  label text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  expires_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS enterprise_codes_tenant_idx
  ON enterprise_codes (tenant_id, created_at);
