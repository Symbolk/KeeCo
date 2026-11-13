CREATE TABLE application_connections (
  id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL REFERENCES application_installations(id),
  connection_key TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0), record_json TEXT NOT NULL,
  UNIQUE(installation_id,connection_key)
);
CREATE FUNCTION reject_application_connection_identity_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'app_connection_identity_immutable'; END $$;
CREATE TRIGGER application_connection_identity_immutable
BEFORE UPDATE OF id,installation_id,connection_key ON application_connections
FOR EACH ROW EXECUTE FUNCTION reject_application_connection_identity_update();
