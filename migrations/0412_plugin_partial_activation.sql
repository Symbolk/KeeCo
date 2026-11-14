-- Admit healthy capabilities of a partially active plugin on existing installations.
ALTER TABLE plugin_installations DROP CONSTRAINT plugin_installations_observed_state_check;
ALTER TABLE plugin_installations ADD CONSTRAINT plugin_installations_observed_state_check
  CHECK (observed_state IN (
    'installed_disabled', 'activating', 'active', 'partially_active', 'releasing', 'failed', 'tombstoned'
  ));

CREATE OR REPLACE FUNCTION fence_standard_skill_run_admission() RETURNS trigger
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
