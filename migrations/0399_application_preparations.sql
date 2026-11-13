CREATE TABLE application_preparation_leases (
  installation_id TEXT PRIMARY KEY REFERENCES application_installations(id),
  id TEXT NOT NULL UNIQUE, runtime_id TEXT NOT NULL,
  control_revision INTEGER NOT NULL CHECK(control_revision>0), expires_at BIGINT NOT NULL
);
CREATE TABLE application_prepared_revisions (
  id TEXT PRIMARY KEY, installation_id TEXT NOT NULL REFERENCES application_installations(id),
  version_id TEXT NOT NULL REFERENCES application_versions(id), record_json TEXT NOT NULL
);
CREATE FUNCTION reject_application_prepared_revision_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'app_prepared_revision_immutable'; END $$;
CREATE TRIGGER application_prepared_revision_immutable BEFORE UPDATE ON application_prepared_revisions
FOR EACH ROW EXECUTE FUNCTION reject_application_prepared_revision_update();
