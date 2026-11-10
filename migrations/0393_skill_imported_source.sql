-- Instruction-only import provenance (public GitHub SKILL.md); new revisions only.
-- Historical rows keep their exact identity and content.
ALTER TABLE skill_revisions ADD COLUMN imported_source jsonb;
ALTER TABLE skill_revisions ADD CONSTRAINT skill_imported_source_exclusive CHECK (
  imported_source IS NULL OR imported_source = 'null'::jsonb OR
  ((external_source IS NULL OR external_source = 'null'::jsonb) AND
   (native_build IS NULL OR native_build = 'null'::jsonb) AND
   jsonb_typeof(imported_source) = 'object')
);
CREATE FUNCTION guard_skill_imported_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.imported_source IS DISTINCT FROM OLD.imported_source THEN
    RAISE EXCEPTION 'skill_imported_source_immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER skill_imported_revision_immutable BEFORE UPDATE ON skill_revisions
FOR EACH ROW EXECUTE FUNCTION guard_skill_imported_revision();
