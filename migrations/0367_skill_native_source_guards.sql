-- Skill provenance is insertion-only. Never bless or rewrite historical rows.
-- The domain retains Skill/revision identities; normal catalog mutations and
-- monotone revision revocation remain separate from immutable authoring facts.
CREATE FUNCTION guard_skill_native_origin() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'skill_source_record_retained'
      USING ERRCODE = '23514', CONSTRAINT = 'skill_native_origin_immutable';
  END IF;
  IF NEW.creation_evidence IS DISTINCT FROM OLD.creation_evidence THEN
    RAISE EXCEPTION 'skill_creation_evidence_immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'skill_native_origin_immutable';
  END IF;
  -- Historical writers may have stored either SQL NULL or JSON null.
  IF OLD.creation_evidence IS NOT NULL AND OLD.creation_evidence <> 'null'::jsonb
     AND ROW(NEW.id, NEW.tenant_id, NEW.key, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
         ROW(OLD.id, OLD.tenant_id, OLD.key, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'skill_creation_binding_immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'skill_native_origin_immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER skill_native_origin_immutable
BEFORE UPDATE OR DELETE ON skills
FOR EACH ROW EXECUTE FUNCTION guard_skill_native_origin();

CREATE FUNCTION guard_skill_native_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'skill_source_record_retained'
      USING ERRCODE = '23514', CONSTRAINT = 'skill_native_revision_immutable';
  END IF;
  IF NEW.native_build IS DISTINCT FROM OLD.native_build THEN
    RAISE EXCEPTION 'skill_native_build_immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'skill_native_revision_immutable';
  END IF;
  IF OLD.native_build IS NOT NULL AND OLD.native_build <> 'null'::jsonb THEN
    IF ROW(NEW.id, NEW.tenant_id, NEW.skill_id, NEW.revision_number, NEW.status,
           NEW.manifest, NEW.manifest_digest, NEW.source_digest, NEW.reason_codes,
           NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.tenant_id, OLD.skill_id, OLD.revision_number, OLD.status,
           OLD.manifest, OLD.manifest_digest, OLD.source_digest, OLD.reason_codes,
           OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'skill_native_revision_binding_immutable'
        USING ERRCODE = '23514', CONSTRAINT = 'skill_native_revision_immutable';
    END IF;
    IF OLD.revoked AND NOT NEW.revoked THEN
      RAISE EXCEPTION 'skill_native_revocation_irreversible'
        USING ERRCODE = '23514', CONSTRAINT = 'skill_native_revision_immutable';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER skill_native_revision_immutable
BEFORE UPDATE OR DELETE ON skill_revisions
FOR EACH ROW EXECUTE FUNCTION guard_skill_native_revision();
