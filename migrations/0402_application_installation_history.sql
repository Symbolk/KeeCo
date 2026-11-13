-- Preserve configuration and version recovery evidence without changing installation identity.
CREATE TABLE application_installation_history (
  id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL REFERENCES application_installations(id),
  record_json TEXT NOT NULL
);
CREATE INDEX application_installation_history_installation ON application_installation_history(installation_id,id);
CREATE FUNCTION reject_application_installation_history_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'app_installation_history_immutable'; END $$;
CREATE TRIGGER application_installation_history_immutable BEFORE UPDATE ON application_installation_history
FOR EACH ROW EXECUTE FUNCTION reject_application_installation_history_update();
