-- 0073: Tenant kind fractal (identity/RBAC target design D7).
--
-- identity_tenants.kind distinguishes a single-user personal space from a
-- full organization surface. Existing rows predate the fractal and are all
-- organization-semantics tenants, so the backfill default is 'organization';
-- new rows default to 'organization' as well — a 'personal' row may only be
-- written explicitly by the self-service registration path (D8), never by
-- the provisioning anchor upsert (which stays ON CONFLICT DO NOTHING and
-- must not overwrite an existing kind).

ALTER TABLE identity_tenants
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'organization'
    CHECK (kind IN ('personal', 'organization'));
