-- Add provenance only to new revisions. Historical rows retain their exact identity/content.
ALTER TABLE skill_revisions ADD COLUMN external_source jsonb;
ALTER TABLE skill_revisions ADD CONSTRAINT skill_external_source_exclusive CHECK (
  external_source IS NULL OR external_source = 'null'::jsonb OR
  ((native_build IS NULL OR native_build = 'null'::jsonb) AND jsonb_typeof(external_source) = 'object')
);
CREATE FUNCTION guard_skill_external_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.external_source IS DISTINCT FROM OLD.external_source THEN
    RAISE EXCEPTION 'skill_external_source_immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.external_source IS NOT NULL AND OLD.external_source <> 'null'::jsonb THEN
    IF ROW(NEW.id,NEW.tenant_id,NEW.skill_id,NEW.revision_number,NEW.status,NEW.manifest,
           NEW.manifest_digest,NEW.source_digest,NEW.reason_codes,NEW.created_by,NEW.created_at)
       IS DISTINCT FROM
       ROW(OLD.id,OLD.tenant_id,OLD.skill_id,OLD.revision_number,OLD.status,OLD.manifest,
           OLD.manifest_digest,OLD.source_digest,OLD.reason_codes,OLD.created_by,OLD.created_at)
       OR (OLD.revoked AND NOT NEW.revoked) THEN
      RAISE EXCEPTION 'skill_external_binding_immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER skill_external_revision_immutable BEFORE UPDATE ON skill_revisions
FOR EACH ROW EXECUTE FUNCTION guard_skill_external_revision();
