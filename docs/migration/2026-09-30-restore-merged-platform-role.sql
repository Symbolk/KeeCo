-- Targeted repair for the administrator identities confirmed by their owner.
-- Dry-run by default. Apply only with psql -v ON_ERROR_STOP=1 -v apply=true.
-- Never infer ownership or grant roles by email: both legacy ids must already
-- map to this exact migrated user. Ordinary migrate-identity reruns stay inert.
\if :{?apply}
\else
\set apply false
\endif

BEGIN;
SET LOCAL search_path = keeco, public;

DO $repair$
DECLARE
  target constant text := 'usr_60b4b68d86af9c6383d41cca';
  before_roles jsonb;
  after_roles jsonb;
  platform_role text;
BEGIN
  SELECT roles INTO before_roles FROM identity_users
  WHERE id = target AND email = 'zhoupeng@tlaic.ac.cn'
    AND tenant_id = 'local' AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expected migrated administrator is unavailable';
  END IF;

  IF EXISTS (SELECT 1 FROM identity_audit_log
    WHERE resource_id = target AND action = 'identity.legacy.platform-role.restore') THEN
    RAISE NOTICE 'Repair already recorded; no grants changed';
    RETURN;
  END IF;
  IF before_roles <> '["member","tenant_admin"]'::jsonb OR
    (SELECT coalesce(jsonb_agg(r.code ORDER BY r.code), '[]'::jsonb)
      FROM identity_user_roles ur JOIN identity_roles r ON r.id = ur.role_id
      WHERE ur.user_id = target) <> before_roles THEN
    RAISE EXCEPTION 'Current roles differ from the reviewed member/tenant-admin bindings';
  END IF;
  IF EXISTS (SELECT 1 FROM identity_audit_log
    WHERE resource_id = target AND action LIKE '%roles%') THEN
    RAISE EXCEPTION 'An intervening role administration requires operator review';
  END IF;

  IF (SELECT count(*) FROM identity_migration_map
    WHERE identity_user_id = target AND legacy_user_id IN ('F7qkCdATouw2','GT8rkbgV47Kp')) <> 2 THEN
    RAISE EXCEPTION 'Both original identity mappings are required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u
    JOIN public.user_roles ur ON ur.user_id = u.id
    JOIN public.roles r ON r.id = ur.role_id
    WHERE u.id = 'GT8rkbgV47Kp' AND u.email = 'zhoupeng@tlaic.ac.cn'
      AND coalesce(u.tenant_id, '') = '' AND u.status = 'active' AND NOT u.deleted
      AND r.code = 'system_admin') OR
    NOT EXISTS (SELECT 1 FROM public.users u
    JOIN public.user_roles ur ON ur.user_id = u.id
    JOIN public.roles r ON r.id = ur.role_id
    WHERE u.id = 'F7qkCdATouw2' AND u.email = 'zhoupeng@tlaic.ac.cn'
      AND u.tenant_id = '7Qx4mN9pL2aZ' AND u.status = 'active' AND NOT u.deleted
      AND r.code = 'tenant_admin') THEN
    RAISE EXCEPTION 'Original active administrator grants are not present';
  END IF;

  SELECT id INTO platform_role FROM identity_roles
    WHERE code = 'system_admin' AND scope = 'platform' AND NOT deleted;
  IF NOT FOUND THEN RAISE EXCEPTION 'Canonical platform role is unavailable'; END IF;
  INSERT INTO identity_user_roles (user_id, role_id) VALUES (target, platform_role);
  SELECT jsonb_agg(r.code ORDER BY r.code) INTO after_roles
    FROM identity_user_roles ur JOIN identity_roles r ON r.id = ur.role_id
    WHERE ur.user_id = target;
  UPDATE identity_users SET roles = after_roles, updated_at = now() WHERE id = target;
  INSERT INTO identity_audit_log
    (tenant_id, actor_kind, actor_subject_id, action, resource_type, resource_id, payload, created_at)
  VALUES ('local', 'service', 'reviewed-legacy-migration-repair',
    'identity.legacy.platform-role.restore', 'user', target,
    jsonb_build_object('beforeRoles', before_roles, 'afterRoles', after_roles,
      'legacyUserIds', jsonb_build_array('F7qkCdATouw2','GT8rkbgV47Kp'),
      'reason', 'Owner confirmed both existing administrator grants; duplicate migration omitted the platform grant'), now());
END
$repair$;

SELECT id, roles FROM identity_users WHERE id = 'usr_60b4b68d86af9c6383d41cca';
\if :apply
COMMIT;
\else
ROLLBACK;
\endif
