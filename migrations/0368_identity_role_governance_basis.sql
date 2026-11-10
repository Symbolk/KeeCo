-- Exact original audit references; historical bindings remain unproven.
ALTER TABLE identity_user_roles ADD COLUMN governance_basis jsonb
  CHECK (governance_basis IS NULL OR jsonb_typeof(governance_basis) = 'object');
ALTER TABLE identity_tenant_roles ADD COLUMN governance_basis jsonb
  CHECK (governance_basis IS NULL OR jsonb_typeof(governance_basis) = 'object');
ALTER TABLE identity_tenant_role_assignments ADD COLUMN governance_basis jsonb
  CHECK (governance_basis IS NULL OR jsonb_typeof(governance_basis) = 'object');

-- Existing directory/import writers cannot retain a receipt for changed facts.
-- Updating only the evidence column is reserved to the original audit transaction.
CREATE FUNCTION invalidate_identity_role_governance_basis() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.governance_basis := NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER invalidate_direct_role_governance_basis
  BEFORE INSERT OR UPDATE OF user_id, role_id ON identity_user_roles
  FOR EACH ROW EXECUTE FUNCTION invalidate_identity_role_governance_basis();
CREATE TRIGGER invalidate_role_definition_governance_basis
  BEFORE INSERT OR UPDATE OF tenant_id, name, permission_template, status ON identity_tenant_roles
  FOR EACH ROW EXECUTE FUNCTION invalidate_identity_role_governance_basis();
CREATE TRIGGER invalidate_role_assignment_governance_basis
  BEFORE INSERT OR UPDATE OF tenant_id, user_id, role_id, scope, status ON identity_tenant_role_assignments
  FOR EACH ROW EXECUTE FUNCTION invalidate_identity_role_governance_basis();
