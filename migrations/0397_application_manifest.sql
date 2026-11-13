ALTER TABLE application_versions ADD COLUMN app_yaml TEXT;
CREATE FUNCTION enforce_application_manifest() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.app_yaml IS NULL OR length(NEW.app_yaml)=0 THEN
    RAISE EXCEPTION 'app_manifest_required';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER application_manifest_required BEFORE INSERT ON application_versions
  FOR EACH ROW EXECUTE FUNCTION enforce_application_manifest();
CREATE TRIGGER application_manifest_immutable BEFORE UPDATE OF app_yaml ON application_versions
  FOR EACH ROW EXECUTE FUNCTION reject_application_version_update();
