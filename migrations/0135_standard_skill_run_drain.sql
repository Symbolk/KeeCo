-- A standard Skill closes admission before its immutable revision is revoked.
-- Locking the installation row serializes a Run insert with disable/upgrade:
-- a Run admitted before the transition is visible to the owner's drain query,
-- while a later insert sees desired_state != enabled and is rejected.
CREATE UNIQUE INDEX standard_skill_owners_revision_identity
  ON standard_skill_owners (tenant_id, revision_id)
  WHERE revision_id IS NOT NULL;

CREATE INDEX agent_runs_active_skill_binding
  ON agent_runs USING gin (binding jsonb_path_ops)
  WHERE status IN ('pending', 'running', 'canceling') AND binding IS NOT NULL;

CREATE FUNCTION fence_standard_skill_run_admission() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  pin jsonb;
  owner_state text;
  desired text;
  observed text;
BEGIN
  IF NEW.binding IS NULL OR jsonb_typeof(NEW.binding->'skills') IS DISTINCT FROM 'array' THEN
    RETURN NEW;
  END IF;
  FOR pin IN SELECT value FROM jsonb_array_elements(NEW.binding->'skills') LOOP
    SELECT owner.state, installation.desired_state, installation.observed_state
      INTO owner_state, desired, observed
      FROM standard_skill_owners AS owner
      JOIN plugin_installations AS installation
        ON installation.id = owner.installation_id
       AND installation.tenant_id = owner.tenant_id
     WHERE owner.tenant_id = NEW.tenant_id
       AND owner.revision_id = pin->>'revisionId'
      FOR SHARE OF installation;
    IF FOUND AND (owner_state <> 'active' OR desired <> 'enabled' OR observed NOT IN ('active','partially_active')) THEN
      RAISE EXCEPTION 'standard skill revision % is not accepting new runs',
        pin->>'revisionId' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agent_runs_standard_skill_admission
  BEFORE INSERT OR UPDATE OF binding ON agent_runs
  FOR EACH ROW EXECUTE FUNCTION fence_standard_skill_run_admission();
