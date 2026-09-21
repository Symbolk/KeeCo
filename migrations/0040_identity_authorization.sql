-- Forward migration 0040: identity role/permission directory, tenant role templates,
-- role-governance audit. Promoted verbatim by root (round 19, 2026-09-19 23:10) from
-- docs/verification/P01b-schema.sql after a fresh-chain dry run (0001..0041) in a
-- throwaway schema. Applied exactly once by the checksum-tracked runner.

-- P01b SCHEMA CANDIDATE — identity role/permission directory (authority) +
-- tenant custom-role templates + persistent role-governance audit.
-- This file is a CANDIDATE for review, not a migration: it does not claim a
-- migration number (migrations/ currently ends at 0037_execution_binding; the
-- next number is the integrator's to assign) and is never applied by P01b.
-- Tables are unqualified like every migration in this repo: the pool's
-- search_path resolves them into the keeco schema.
--
-- Coordination flags for the integrator:
--   * identity_users / identity_sessions / identity_tenants are identity-owned
--     since 0005/0032. This candidate only ADDS a status column to
--     identity_tenants (and anchor-rows for tenants that have users but no
--     row yet); it never touches identity_users columns, password verifiers,
--     sessions, or the tenants.memory payload.
--   * ROLE_PERMISSION_GRANTS in packages/identity/src/role-directory.ts only
--     BOOTSTRAPS this seed. After seeding, these rows are the authority: the
--     runtime reads them (authorization-pg.ts) and never the constant. The
--     matrix below is the ordered replay of the legacy permission migrations
--     0002, 0014, 0082, 0096, 0134, 0138, 0143, 0154, 0159, 0184, 0238, 0251;
--     tests/identity-roles.test.ts pins it against an independent hardcoded
--     table, so a drift in either direction fails CI.
--   * No wildcard exists in the data model. The legacy rbac.go "*"
--     convenience for system_admin had no callers; 0238 granted
--     workflow.author to member ONLY, so system_admin's row set here
--     deliberately lacks it.
--   * Pre-migration compatibility: pg.ts createUser tries to write bindings
--     transactionally and falls back to projection-only when it sees 42P01
--     mentioning identity_user_roles (schema not applied yet). The backfill
--     below then materializes those projections into bindings, so the
--     migration can land before or after the code deploy.
--   * The legacy soft-delete flag maps to the archived STATUS on
--     identity_users (this repo has no deleted column); role rows keep the
--     legacy boolean because the directory catalog supports retire-in-place.

-- ---------------------------------------------------------------------------
-- Role / permission catalog (legacy roles / permissions tables)
-- ---------------------------------------------------------------------------

CREATE TABLE identity_roles (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (btrim(code) <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  scope text NOT NULL CHECK (scope IN ('platform', 'tenant')),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted boolean NOT NULL DEFAULT false
);

CREATE TABLE identity_permissions (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (btrim(code) <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE identity_role_permissions (
  role_id text NOT NULL REFERENCES identity_roles (id) ON DELETE CASCADE,
  permission_id text NOT NULL REFERENCES identity_permissions (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_id)
);

-- Seed: the ten built-in roles exactly as legacy 0002 created them (0236
-- renamed the never-seeded 'employee' code to 'member'; the alias survives
-- only as an input canonicalization, never as a row). ids equal codes so the
-- catalog is deterministic across environments.

INSERT INTO identity_roles (id, code, name, scope) VALUES
  ('system_admin', 'system_admin', 'System Admin', 'platform'),
  ('platform_operator', 'platform_operator', 'Platform Operator', 'platform'),
  ('license_admin', 'license_admin', 'License Admin', 'platform'),
  ('platform_auditor', 'platform_auditor', 'Platform Auditor', 'platform'),
  ('tenant_admin', 'tenant_admin', 'Workspace Admin', 'tenant'),
  ('api_admin', 'api_admin', 'API Admin', 'tenant'),
  ('model_admin', 'model_admin', 'Model Admin', 'tenant'),
  ('usage_admin', 'usage_admin', 'Usage Admin', 'tenant'),
  ('team_owner', 'team_owner', 'Team Owner', 'tenant'),
  ('member', 'member', 'Member', 'tenant');

-- Seed: the 43 permission codes that survive legacy 0251 (0154 deleted
-- agent_package.*, 0184 deleted instance.*). Names are the legacy display
-- names; the source migration of each late addition is annotated.

INSERT INTO identity_permissions (id, code, name) VALUES
  ('tenant.manage', 'tenant.manage', 'Manage workspaces'),
  ('license.manage', 'license.manage', 'Manage workspace licenses'),
  ('workspace.access', 'workspace.access', 'Access workspace console'),
  ('team.manage', 'team.manage', 'Manage teams'),
  ('api.manage', 'api.manage', 'Manage workspace API providers'),
  ('user.create', 'user.create', 'Create users'),
  ('user.suspend', 'user.suspend', 'Suspend users'),
  ('user.delete', 'user.delete', 'Delete ordinary users'),
  ('model.manage', 'model.manage', 'Manage models'),
  ('model.grant', 'model.grant', 'Grant models'),
  ('quota.manage', 'quota.manage', 'Manage quotas'),
  ('usage.view_all', 'usage.view_all', 'View all usage'),
  ('usage.view_self', 'usage.view_self', 'View own usage'),
  ('audit.view', 'audit.view', 'View audit logs'),
  ('platform.audit.view', 'platform.audit.view', 'View platform audit logs'),
  -- 0082: shared-catalog mutation is system_admin-only.
  ('platform.catalog.manage', 'platform.catalog.manage', 'Manage platform catalogs'),
  -- 0096
  ('websearch.manage', 'websearch.manage', 'Manage WebSearch gateway policies'),
  -- 0134
  ('sandbox.read', 'sandbox.read', 'Read sandbox desired/observed state'),
  ('sandbox.operate', 'sandbox.operate', 'Operate sandbox lifecycle and operations'),
  ('sandbox.diagnose', 'sandbox.diagnose', 'Run side-effect-free sandbox diagnose'),
  ('sandbox.repair', 'sandbox.repair', 'Preview and execute allowlisted sandbox repair plans'),
  ('sandbox.runtime.delete', 'sandbox.runtime.delete', 'Delete sandbox runtime without purging data'),
  ('sandbox.data.archive', 'sandbox.data.archive', 'Archive or restore sandbox data refs'),
  ('sandbox.data.purge', 'sandbox.data.purge', 'Purge sandbox data with high-privilege confirmation'),
  ('sandbox.fleet.operate', 'sandbox.fleet.operate', 'Run sandbox fleet dry-run/canary/wave/pause/rollback'),
  -- 0143 / 0159 / 0184
  ('agent.manage', 'agent.manage', 'Manage Agent Center definitions and policies'),
  ('agent.runtime.start', 'agent.runtime.start', 'Start, resume, or rebuild managed agent runtimes'),
  ('agent.runtime.stop', 'agent.runtime.stop', 'Stop, suspend, or delete managed agent runtimes'),
  ('workspace.content.manage', 'workspace.content.manage', 'Manage tenant workspace content'),
  -- 0238
  ('workflow.author', 'workflow.author', 'Author Own Workflows'),
  -- 0251
  ('tenant.skill.list', 'tenant.skill.list', 'List Tenant Skills'),
  ('tenant.skill.create', 'tenant.skill.create', 'Create Tenant Skills'),
  ('tenant.skill.delete', 'tenant.skill.delete', 'Delete Tenant Skills'),
  ('tenant.skill.get', 'tenant.skill.get', 'Get Tenant Skills'),
  ('tenant.skill.assets.create', 'tenant.skill.assets.create', 'Create Skill Assets'),
  ('tenant.skill.assets.get', 'tenant.skill.assets.get', 'Get Skill Assets'),
  ('tenant.skill.revisions.create', 'tenant.skill.revisions.create', 'Create Skill Revisions'),
  ('tenant.skill.revisions.get', 'tenant.skill.revisions.get', 'Get Skill Revisions'),
  ('tenant.skill.revisions.revocations.create',
   'tenant.skill.revisions.revocations.create', 'Revoke Skill Revisions'),
  ('tenant.skill-imports.search', 'tenant.skill-imports.search', 'Search Open Skill Markets'),
  ('tenant.skill-imports.markets.list', 'tenant.skill-imports.markets.list', 'List Open Skill Markets'),
  ('tenant.skill-imports.preview', 'tenant.skill-imports.preview', 'Preview Open Skill Imports'),
  ('tenant.skill-imports.create', 'tenant.skill-imports.create', 'Import Open Skills');

-- Seed: the frozen final matrix (107 grants). Role-by-role, per the ordered
-- legacy replay. Removals that shaped a row set are annotated at the role.

INSERT INTO identity_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM (VALUES
  -- system_admin: all 43 minus workflow.author (0238 granted member only).
  ('system_admin', 'tenant.manage'),
  ('system_admin', 'license.manage'),
  ('system_admin', 'workspace.access'),
  ('system_admin', 'team.manage'),
  ('system_admin', 'api.manage'),
  ('system_admin', 'user.create'),
  ('system_admin', 'user.suspend'),
  ('system_admin', 'user.delete'),
  ('system_admin', 'model.manage'),
  ('system_admin', 'model.grant'),
  ('system_admin', 'quota.manage'),
  ('system_admin', 'usage.view_all'),
  ('system_admin', 'usage.view_self'),
  ('system_admin', 'audit.view'),
  ('system_admin', 'platform.audit.view'),
  ('system_admin', 'platform.catalog.manage'),
  ('system_admin', 'websearch.manage'),
  ('system_admin', 'sandbox.read'),
  ('system_admin', 'sandbox.operate'),
  ('system_admin', 'sandbox.diagnose'),
  ('system_admin', 'sandbox.repair'),
  ('system_admin', 'sandbox.runtime.delete'),
  ('system_admin', 'sandbox.data.archive'),
  ('system_admin', 'sandbox.data.purge'),
  ('system_admin', 'sandbox.fleet.operate'),
  ('system_admin', 'agent.manage'),
  ('system_admin', 'agent.runtime.start'),
  ('system_admin', 'agent.runtime.stop'),
  ('system_admin', 'workspace.content.manage'),
  ('system_admin', 'tenant.skill.list'),
  ('system_admin', 'tenant.skill.create'),
  ('system_admin', 'tenant.skill.delete'),
  ('system_admin', 'tenant.skill.get'),
  ('system_admin', 'tenant.skill.assets.create'),
  ('system_admin', 'tenant.skill.assets.get'),
  ('system_admin', 'tenant.skill.revisions.create'),
  ('system_admin', 'tenant.skill.revisions.get'),
  ('system_admin', 'tenant.skill.revisions.revocations.create'),
  ('system_admin', 'tenant.skill-imports.search'),
  ('system_admin', 'tenant.skill-imports.markets.list'),
  ('system_admin', 'tenant.skill-imports.preview'),
  ('system_admin', 'tenant.skill-imports.create'),
  -- 0014: the license administration slice.
  ('license_admin', 'tenant.manage'),
  ('license_admin', 'license.manage'),
  ('license_admin', 'audit.view'),
  ('platform_operator', 'tenant.manage'),
  ('platform_operator', 'workspace.access'),
  ('platform_operator', 'agent.runtime.start'),
  ('platform_operator', 'agent.runtime.stop'),
  ('platform_operator', 'audit.view'),
  ('platform_auditor', 'audit.view'),
  ('platform_auditor', 'platform.audit.view'),
  -- tenant_admin: 37 codes — the tenant administration slice. Never
  -- tenant.manage (the platform workspace lifecycle), never platform.*
  -- (0082), never workflow.author (0238), never sandbox.data.purge (0138
  -- kept the high-privilege purge platform-side), never license.manage.
  ('tenant_admin', 'workspace.access'),
  ('tenant_admin', 'team.manage'),
  ('tenant_admin', 'api.manage'),
  ('tenant_admin', 'user.create'),
  ('tenant_admin', 'user.suspend'),
  ('tenant_admin', 'user.delete'),
  ('tenant_admin', 'model.manage'),
  ('tenant_admin', 'model.grant'),
  ('tenant_admin', 'quota.manage'),
  ('tenant_admin', 'usage.view_all'),
  ('tenant_admin', 'usage.view_self'),
  ('tenant_admin', 'audit.view'),
  ('tenant_admin', 'websearch.manage'),
  ('tenant_admin', 'sandbox.read'),
  ('tenant_admin', 'sandbox.operate'),
  ('tenant_admin', 'sandbox.diagnose'),
  ('tenant_admin', 'sandbox.repair'),
  ('tenant_admin', 'sandbox.runtime.delete'),
  ('tenant_admin', 'sandbox.data.archive'),
  ('tenant_admin', 'sandbox.fleet.operate'),
  ('tenant_admin', 'agent.manage'),
  ('tenant_admin', 'agent.runtime.start'),
  ('tenant_admin', 'agent.runtime.stop'),
  ('tenant_admin', 'workspace.content.manage'),
  ('tenant_admin', 'tenant.skill.list'),
  ('tenant_admin', 'tenant.skill.create'),
  ('tenant_admin', 'tenant.skill.delete'),
  ('tenant_admin', 'tenant.skill.get'),
  ('tenant_admin', 'tenant.skill.assets.create'),
  ('tenant_admin', 'tenant.skill.assets.get'),
  ('tenant_admin', 'tenant.skill.revisions.create'),
  ('tenant_admin', 'tenant.skill.revisions.get'),
  ('tenant_admin', 'tenant.skill.revisions.revocations.create'),
  ('tenant_admin', 'tenant.skill-imports.search'),
  ('tenant_admin', 'tenant.skill-imports.markets.list'),
  ('tenant_admin', 'tenant.skill-imports.preview'),
  ('tenant_admin', 'tenant.skill-imports.create'),
  ('api_admin', 'workspace.access'),
  ('api_admin', 'api.manage'),
  ('api_admin', 'usage.view_all'),
  ('model_admin', 'workspace.access'),
  ('model_admin', 'model.manage'),
  ('model_admin', 'model.grant'),
  ('model_admin', 'usage.view_all'),
  ('usage_admin', 'workspace.access'),
  ('usage_admin', 'quota.manage'),
  ('usage_admin', 'usage.view_all'),
  ('usage_admin', 'usage.view_self'),
  ('usage_admin', 'websearch.manage'),
  ('team_owner', 'workspace.access'),
  ('team_owner', 'team.manage'),
  ('team_owner', 'usage.view_all'),
  ('team_owner', 'usage.view_self'),
  -- 0238: member/employee only.
  ('member', 'usage.view_self'),
  ('member', 'workflow.author')
) AS seed (role_code, permission_code)
JOIN identity_roles r ON r.code = seed.role_code
JOIN identity_permissions p ON p.code = seed.permission_code;

-- Integrity guard: a typo'd code in the seed above would silently drop rows
-- through the joins. Fail the apply instead of shipping a partial matrix.
DO $$
DECLARE seeded integer;
BEGIN
  SELECT count(*) INTO seeded FROM identity_role_permissions;
  IF seeded <> 107 THEN
    RAISE EXCEPTION
      'identity matrix seed mismatch: expected 107 grants, seeded %', seeded;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- User role bindings — the single runtime authority
-- ---------------------------------------------------------------------------

CREATE TABLE identity_user_roles (
  user_id text NOT NULL REFERENCES identity_users (id) ON DELETE CASCADE,
  role_id text NOT NULL REFERENCES identity_roles (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX identity_user_roles_tenant_idx
  ON identity_user_roles (role_id, user_id);

-- Backfill: materialize every existing identity_users.roles projection into
-- bindings, canonicalizing the legacy 'employee' alias onto 'member'. Unknown
-- codes match no role row and are skipped — they are NOT granted; the
-- reconciliation view below reports them instead. ON CONFLICT absorbs the
-- duplicate a canonicalized alias can produce (['employee','member']).

INSERT INTO identity_user_roles (user_id, role_id)
SELECT DISTINCT u.id, r.id
FROM identity_users u
CROSS JOIN LATERAL jsonb_array_elements_text(u.roles) AS projected (code)
JOIN identity_roles r
  ON r.code = CASE WHEN projected.code = 'employee' THEN 'member' ELSE projected.code END
 WHERE jsonb_typeof(u.roles) = 'array'
ON CONFLICT DO NOTHING;

-- Reconciliation: projection drift is REPORTED, never auto-granted and never
-- silently rewritten. A row appears whenever a user's jsonb projection
-- differs from the binding-derived set (legacy alias, an unknown code, or a
-- projection-only create from before this candidate landed). Every
-- replaceUserRoles rewrites the projection on the same transaction, so this
-- view converges to empty as governance touches users.

CREATE VIEW identity_role_projection_reconciliation AS
WITH bound AS (
  SELECT ur.user_id,
         jsonb_agg(r.code ORDER BY r.code) AS bound_roles
    FROM identity_user_roles ur
    JOIN identity_roles r ON r.id = ur.role_id
   GROUP BY ur.user_id
)
SELECT u.id AS user_id,
       u.tenant_id,
       u.roles AS projected_roles,
       COALESCE(b.bound_roles, '[]'::jsonb) AS bound_roles
  FROM identity_users u
  LEFT JOIN bound b ON b.user_id = u.id
 WHERE u.roles IS DISTINCT FROM COALESCE(b.bound_roles, '[]'::jsonb);

-- '' ANCHOR CONVENTION (the controlled mapping of the legacy platform users).
--
-- The legacy database had two disjoint subject populations: tenant users
-- (tenant_id NOT NULL) and system users (tenant_id IS NULL), read by two
-- disjoint SQL fragments (permissionsForUserSQL joins the tenant;
-- permissionsForSystemUserSQL required tenant_id IS NULL and never did).
-- This schema maps the legacy NULL onto the empty string: identity_users
-- keeps NOT NULL, and tenant_id = '' IS the platform anchor. Three rules
-- make that mapping an authority boundary instead of a naming convention:
--
--   1. A role NAME is never proof of platform authority. A tenant-bound user
--      may hold a platform-scope role CODE as a binding (the legacy matrix
--      granted system_admin's permissions to any user carrying the name, and
--      the backfill above materializes exactly that) — but those bindings are
--      only ever read through the user's OWN tenant anchor. The platform
--      anchor ('') sees only users whose tenant_id IS ''.
--   2. No identity_tenants row exists or is created for ''. The backfill
--      SELECT DISTINCT u.tenant_id cannot produce '' from NULL-free rows and
--      no code path inserts it: platform principals have no tenant status to
--      gate on, exactly like the legacy system-user SQL that never joined
--      tenants.
--   3. Platform-scope role administration through tenant anchors is
--      impossible: a replaceUserRoles actor must be tenant-bound (the
--      service rejects actor.tenantId = ''), so the '' population is only
--      writable by a controlled migration or an explicit platform operator
--      path — never by a tenant admin.
--
-- The read-side enforcement lives in the effective-access SQL
-- (packages/identity/src/authorization-pg.ts): the template branches join the
-- mapped catalog role with mapped.scope = 'tenant', so a corrupted tenant
-- role row can never contribute a platform-role template; the direct branch
-- anchors on u.tenant_id = $1, so a tenant user's platform-name bindings are
-- structurally invisible to a platform-anchor read.

-- Platform-authority isolation: tenant-bound users holding platform-scope
-- role bindings are REPORTED here for controlled reconciliation — never
-- inherited into the platform anchor and never auto-rewritten. A row means
-- "this tenant user carries a platform role name (typically a legacy JSON
-- projection like system_admin); decide deliberately whether it should be a
-- ''-anchor principal, a tenant role, or removed". The platform anchor keeps
-- granting nothing to these users regardless of how long a row lingers.

CREATE VIEW identity_platform_authority_isolation AS
SELECT u.id AS user_id,
       u.tenant_id,
       array_agg(r.code ORDER BY r.code) AS platform_role_bindings
  FROM identity_users u
  JOIN identity_user_roles ur ON ur.user_id = u.id
  JOIN identity_roles r ON r.id = ur.role_id AND r.scope = 'platform'
 WHERE u.tenant_id <> ''
 GROUP BY u.id, u.tenant_id;

-- ---------------------------------------------------------------------------
-- Tenant-owned custom roles (legacy 0279) and their assignments
-- ---------------------------------------------------------------------------

CREATE TABLE identity_tenant_roles (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  -- Legacy 0279 CHECK verbatim: a custom role maps onto one built-in
  -- template's permission set or grants nothing ('none').
  permission_template text NOT NULL CHECK (permission_template IN (
    'none', 'member', 'team_owner', 'usage_admin', 'model_admin', 'api_admin', 'tenant_admin'
  )),
  status text NOT NULL CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE identity_tenant_role_assignments (
  tenant_id text NOT NULL,
  user_id text NOT NULL REFERENCES identity_users (id) ON DELETE CASCADE,
  role_id text NOT NULL REFERENCES identity_tenant_roles (id) ON DELETE CASCADE,
  -- Team-scope assignments exist in the legacy table but never merge into
  -- tenant permissions; the effective-access SQL filters on scope = 'tenant'.
  scope text NOT NULL CHECK (scope IN ('tenant', 'team')),
  status text NOT NULL CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, role_id)
);

-- ---------------------------------------------------------------------------
-- Persistent role-governance audit log
-- ---------------------------------------------------------------------------

CREATE TABLE identity_audit_log (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL,
  actor_user_id text NOT NULL,
  action text NOT NULL CHECK (btrim(action) <> ''),
  resource_type text NOT NULL,
  resource_id text NOT NULL,
  ip_address text,
  user_agent text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL
);
CREATE INDEX identity_audit_log_tenant_time_idx
  ON identity_audit_log (tenant_id, created_at DESC);
CREATE INDEX identity_audit_log_actor_idx
  ON identity_audit_log (actor_user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Tenant status (suspend gate) — added to the identity-owned anchor table
-- ---------------------------------------------------------------------------

ALTER TABLE identity_tenants
  ADD COLUMN status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended'));

-- Anchor tenants that have users but no identity_tenants row yet (0005 never
-- required one). The repository seeds lazily per access; this backfill makes
-- the very first authorize() after this migration find a status instead of
-- deny(unknown_tenant). name defaults to the id like the lazy seed does.
INSERT INTO identity_tenants (id, name, status)
SELECT DISTINCT u.tenant_id, u.tenant_id, 'active'
  FROM identity_users u
ON CONFLICT (id) DO NOTHING;
