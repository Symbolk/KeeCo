-- 0055: A2A peer approval and outbound credential management (P25b closeout).
--
-- Widening-only: introduces the single directory code that gates the
-- operator surface for approved outbound peers and their sealed credentials
-- (apps/api/src/a2a-peers.ts). Tenant admins manage their own deployment
-- scope; system_admin keeps the union. Fail-closed everywhere else — no
-- other role gains protocol-peer authority implicitly.

INSERT INTO identity_permissions (id, code, name) VALUES
  ('a2a.manage', 'a2a.manage', 'Manage A2A peers and outbound credentials');

INSERT INTO identity_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM (VALUES
  ('system_admin', 'a2a.manage'),
  ('tenant_admin', 'a2a.manage')
) AS widening (role_code, permission_code)
JOIN identity_roles r ON r.code = widening.role_code
JOIN identity_permissions p ON p.code = widening.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

DO $$
DECLARE missing integer;
BEGIN
  SELECT count(*) INTO missing
  FROM (VALUES
    ('system_admin', 'a2a.manage'),
    ('tenant_admin', 'a2a.manage')
  ) AS expected (role_code, permission_code)
  LEFT JOIN identity_roles r ON r.code = expected.role_code
  LEFT JOIN identity_permissions p ON p.code = expected.permission_code
  LEFT JOIN identity_role_permissions rp ON rp.role_id = r.id AND rp.permission_id = p.id
  WHERE r.id IS NULL OR p.id IS NULL OR rp.role_id IS NULL;
  IF missing > 0 THEN
    RAISE EXCEPTION '0055 a2a.manage grants incomplete: % missing', missing;
  END IF;
END $$;
