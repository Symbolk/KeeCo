-- App Store management is separate from platform enterprise lifecycle and invocation.
-- UUID v7 assigned once by the trusted backend @keeco/ids newEntityId() generator.
INSERT INTO identity_permissions (id, code, name) VALUES
  ('01a1914b-b7b6-742e-8efe-adf60048a6f9', 'app-store.manage', 'Manage enterprise App Store catalog and installations');

INSERT INTO identity_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM identity_roles r CROSS JOIN identity_permissions p
WHERE r.code IN ('system_admin', 'tenant_admin') AND p.code = 'app-store.manage';

DO $$
BEGIN
  IF (SELECT count(*) FROM identity_role_permissions rp
      JOIN identity_roles r ON r.id = rp.role_id
      JOIN identity_permissions p ON p.id = rp.permission_id
      WHERE p.code = 'app-store.manage' AND r.code IN ('system_admin', 'tenant_admin')) <> 2
  THEN RAISE EXCEPTION 'App Store management administrator grants are incomplete';
  END IF;
END $$;
