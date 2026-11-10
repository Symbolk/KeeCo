-- Forward migration 0050: resource-authorization permission codes (plugin.*
-- / mcp.*) and built-in role grants. Promoted verbatim by root (round 22,
-- 2026-09-20 02:10) from docs/verification/P01-authz-seed.sql; depends on 0040.

-- Round 22 seed candidate (P01 task 1): resource-authorization permission
-- codes (plugin.* / mcp.*) and their built-in role grants. CANDIDATE for
-- review — it claims no migration number; root promotes it (migrations/
-- currently ends at 0049_mcp_installed.sql; the next number, 0050, is
-- root's to assign). Applied exactly once by the checksum-tracked runner;
-- like every migration in this repo it is written one-shot, NOT idempotent
-- (re-applying after promotion is the runner's job to prevent).
--
-- Authority discipline (same as 0040): this seed only BOOTSTRAPS the rows.
-- After it runs, identity_permissions / identity_role_permissions are the
-- authority — refining a grant later is a DB row change, no code deploy.
-- The constants in packages/identity/src/resource-permissions.ts mirror
-- these rows for the memory backend and are pinned against them by
-- tests/identity-authorization-resource.test.ts; the PG rehearsal
-- (tests/identity-authorization-resource-pg.test.ts, root-run) pins the
-- seeded counts (53 permissions, 129 grants) against the real database.
--
-- Deployment order: apply BEFORE wiring the app.ts adapters. Until it runs,
-- authorize() answers unknown_permission for every code below — fail-closed,
-- identical to any other unseeded code.
--
-- Grant rationale (see resource-permissions.ts for the full contract):
--   * system_admin, tenant_admin: all ten (the resource slice follows the
--     two full-administration roles, like agent.manage / sandbox.* before);
--   * member: plugin.read + plugin.invoke only. plugin.invoke lets a member
--     execute an mcp-server COMPONENT through the standard platform;
--     InstalledMcpPolicy.authorize('call') then independently demands
--     mcp.call, so the MCP layer cannot be reached on plugin.invoke alone;
--   * mcp.* deliberately NOT granted to member: outbound MCP traffic is
--     operator-approved. Humans get mcp.* through a role carrying it; machine
--     principals get mcp.call through service-account scopes, not roles;
--   * platform_operator, license_admin, platform_auditor, api_admin,
--     model_admin, usage_admin, team_owner: no rows here — their legacy
--     slices have no resource-authorization surface. They are stated in the
--     code constant as empty sets; absent rows are the same fact in SQL.

-- Seed: the ten resource-authorization permission codes (ids equal codes,
-- the 0040 convention, so the catalog is deterministic across environments).

INSERT INTO identity_permissions (id, code, name) VALUES
  ('plugin.import', 'plugin.import', 'Import plugin packages'),
  ('plugin.manage', 'plugin.manage', 'Manage plugin installations'),
  ('plugin.invoke', 'plugin.invoke', 'Invoke plugin components'),
  ('plugin.read', 'plugin.read', 'Read plugin catalogs and installations'),
  ('plugin.recover', 'plugin.recover', 'Recover failed plugin operations'),
  ('mcp.approve', 'mcp.approve', 'Approve installed MCP server configurations'),
  ('mcp.connect', 'mcp.connect', 'Connect installed MCP servers'),
  ('mcp.list', 'mcp.list', 'List installed MCP servers and tools'),
  ('mcp.call', 'mcp.call', 'Call installed MCP tools'),
  ('mcp.recover', 'mcp.recover', 'Recover installed MCP bindings');

-- Seed: the 22 resource grants on top of the frozen legacy 107.

INSERT INTO identity_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM (VALUES
  -- system_admin: all ten.
  ('system_admin', 'plugin.import'),
  ('system_admin', 'plugin.manage'),
  ('system_admin', 'plugin.invoke'),
  ('system_admin', 'plugin.read'),
  ('system_admin', 'plugin.recover'),
  ('system_admin', 'mcp.approve'),
  ('system_admin', 'mcp.connect'),
  ('system_admin', 'mcp.list'),
  ('system_admin', 'mcp.call'),
  ('system_admin', 'mcp.recover'),
  -- tenant_admin: all ten.
  ('tenant_admin', 'plugin.import'),
  ('tenant_admin', 'plugin.manage'),
  ('tenant_admin', 'plugin.invoke'),
  ('tenant_admin', 'plugin.read'),
  ('tenant_admin', 'plugin.recover'),
  ('tenant_admin', 'mcp.approve'),
  ('tenant_admin', 'mcp.connect'),
  ('tenant_admin', 'mcp.list'),
  ('tenant_admin', 'mcp.call'),
  ('tenant_admin', 'mcp.recover'),
  -- member: the narrow pair (0238-style member-minimalism; mcp.* withheld).
  ('member', 'plugin.read'),
  ('member', 'plugin.invoke')
) AS seed (role_code, permission_code)
JOIN identity_roles r ON r.code = seed.role_code
JOIN identity_permissions p ON p.code = seed.permission_code;

-- Integrity guard (0040 convention): a typo'd code above would silently drop
-- rows through the joins. Fail the apply instead of shipping a partial
-- matrix — 107 legacy grants + 22 resource grants = 129.
DO $$
DECLARE seeded integer;
BEGIN
  SELECT count(*) INTO seeded FROM identity_role_permissions;
  IF seeded <> 129 THEN
    RAISE EXCEPTION
      'identity matrix seed mismatch: expected 129 grants, seeded %', seeded;
  END IF;
  SELECT count(*) INTO seeded FROM identity_permissions;
  IF seeded <> 53 THEN
    RAISE EXCEPTION
      'identity permission seed mismatch: expected 53 permissions, seeded %', seeded;
  END IF;
END $$;
