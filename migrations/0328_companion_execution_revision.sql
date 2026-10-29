-- Preserve existing execution fences; only notification edits keep their epoch.
ALTER TABLE companion_settings ADD COLUMN execution_revision bigint NOT NULL DEFAULT 1;
UPDATE companion_settings SET execution_revision=revision;
CREATE FUNCTION companion_execution_policy_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.settings::jsonb - 'notifications') IS DISTINCT FROM (NEW.settings::jsonb - 'notifications') THEN
    NEW.execution_revision := OLD.execution_revision + 1;
  ELSE
    NEW.execution_revision := OLD.execution_revision;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER companion_execution_policy_changed BEFORE UPDATE OF settings ON companion_settings
FOR EACH ROW EXECUTE FUNCTION companion_execution_policy_changed();
