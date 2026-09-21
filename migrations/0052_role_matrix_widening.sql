-- 0052: role-matrix widening (design docs/plans/2026-09-20-identity-rbac-target-design.md, D2).
--
-- DIVERGENCE POINT: up to 0050 the identity matrix was a pure replay of the
-- legacy migration history. From this migration on, the matrix is PRODUCT
-- semantics. Every change here is widening-only (只增不缩): no grant is
-- revoked, so existing subjects can only gain capabilities.
--
-- The three D2 corrections plus one derivation consequence:
--   member        += workspace.access        — 0238 leftover: the most common
--                                              role could not enter the workspace.
--   system_admin  += workflow.author         — 0238 leftover: the highest role
--                                              could not author workflows.
--   L1 roles      += the B0 (member baseline) codes each lacks — a scoped
--                    admin is a member first:
--                    api_admin    += usage.view_self, workflow.author
--                    model_admin  += usage.view_self, workflow.author
--                    usage_admin  += workflow.author
--                    team_owner   += workflow.author
--   model_admin   += workspace.content.manage — closes the knowledge-surface
--                    derivation debt (app.ts judged model.manage to derive
--                    workspace.content.manage; after this grant the surface
--                    judges its own code with an identical role set).
--   tenant_admin  += workflow.author         — D1 derivation consequence
--                    (tenant_admin = B0 + ∪L1 + A0); flagged for owner review.
--
-- Idempotent: ON CONFLICT DO NOTHING; the count assertion below tolerates
-- re-runs and pre-existing hand-grants by checking the ten rows exist rather
-- than a global total.

INSERT INTO identity_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM (VALUES
  ('member', 'workspace.access'),
  ('system_admin', 'workflow.author'),
  ('api_admin', 'usage.view_self'),
  ('api_admin', 'workflow.author'),
  ('model_admin', 'usage.view_self'),
  ('model_admin', 'workflow.author'),
  ('model_admin', 'workspace.content.manage'),
  ('usage_admin', 'workflow.author'),
  ('team_owner', 'workflow.author'),
  ('tenant_admin', 'workflow.author')
) AS widening (role_code, permission_code)
JOIN identity_roles r ON r.code = widening.role_code
JOIN identity_permissions p ON p.code = widening.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE missing integer;
BEGIN
  SELECT count(*) INTO missing
  FROM (VALUES
    ('member', 'workspace.access'),
    ('system_admin', 'workflow.author'),
    ('api_admin', 'usage.view_self'),
    ('api_admin', 'workflow.author'),
    ('model_admin', 'usage.view_self'),
    ('model_admin', 'workflow.author'),
    ('model_admin', 'workspace.content.manage'),
    ('usage_admin', 'workflow.author'),
    ('team_owner', 'workflow.author'),
    ('tenant_admin', 'workflow.author')
  ) AS widening (role_code, permission_code)
  WHERE NOT EXISTS (
    SELECT 1
    FROM identity_role_permissions rp
    JOIN identity_roles r ON r.id = rp.role_id
    JOIN identity_permissions p ON p.id = rp.permission_id
    WHERE r.code = widening.role_code AND p.code = widening.permission_code
  );
  IF missing <> 0 THEN
    RAISE EXCEPTION '0052 role-matrix widening incomplete: % grants missing', missing;
  END IF;
END $$;
