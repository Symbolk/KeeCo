-- Source evidence stays immutable during normal operation. The authenticated
-- whole-space purge has already locked the personal tenant and written its receipt.
CREATE FUNCTION has_personal_space_purge_receipt(row_tenant text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT current_setting('keeco.purge', true) = 'on' AND EXISTS (
    SELECT 1 FROM personal_space_deletions d
    JOIN identity_tenants t ON t.id = d.target_tenant_id AND t.kind = 'personal'
    WHERE d.id = current_setting('keeco.purge_receipt', true)
      AND d.target_tenant_id = row_tenant
  )
$$;

CREATE FUNCTION guard_skill_source_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF has_personal_space_purge_receipt(OLD.tenant_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'skill_source_record_retained' USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
END;
$$;

DROP TRIGGER skill_native_origin_immutable ON skills;
CREATE TRIGGER skill_native_origin_immutable BEFORE UPDATE ON skills
FOR EACH ROW EXECUTE FUNCTION guard_skill_native_origin();
CREATE TRIGGER skill_native_origin_delete BEFORE DELETE ON skills
FOR EACH ROW EXECUTE FUNCTION guard_skill_source_deletion();

DROP TRIGGER skill_native_revision_immutable ON skill_revisions;
CREATE TRIGGER skill_native_revision_immutable BEFORE UPDATE ON skill_revisions
FOR EACH ROW EXECUTE FUNCTION guard_skill_native_revision();
CREATE TRIGGER skill_native_revision_delete BEFORE DELETE ON skill_revisions
FOR EACH ROW EXECUTE FUNCTION guard_skill_source_deletion();

CREATE OR REPLACE FUNCTION reject_model_source_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND has_personal_space_purge_receipt(OLD.tenant_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'model_source_immutable';
END;
$$;
