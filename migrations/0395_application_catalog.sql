CREATE TABLE applications (
  id TEXT PRIMARY KEY,
  owner_kind TEXT NOT NULL CHECK(owner_kind IN ('local-owner','account','enterprise')),
  owner_id TEXT NOT NULL, app_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('builtin','os','external','standalone')),
  meta_json TEXT NOT NULL, visibility TEXT NOT NULL CHECK(visibility IN ('owner','public')),
  created_at TEXT NOT NULL, UNIQUE(owner_kind,owner_id,app_key)
);
CREATE TABLE application_versions (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL REFERENCES applications(id),
  version_label TEXT NOT NULL, artifact_digest TEXT NOT NULL, definition_json TEXT NOT NULL,
  created_at TEXT NOT NULL, published_at TEXT, revoked_at TEXT,
  UNIQUE(app_id,version_label), UNIQUE(app_id,id)
);
CREATE TABLE application_heads (
  app_id TEXT PRIMARY KEY REFERENCES applications(id), version_id TEXT,
  revision INTEGER NOT NULL CHECK(revision>=0),
  FOREIGN KEY(app_id,version_id) REFERENCES application_versions(app_id,id)
);
CREATE FUNCTION reject_application_identity_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'app_identity_immutable'; END $$;
CREATE TRIGGER application_identity_immutable
  BEFORE UPDATE OF id,owner_kind,owner_id,app_key,kind,created_at ON applications
  FOR EACH ROW EXECUTE FUNCTION reject_application_identity_update();
CREATE FUNCTION reject_application_version_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'app_version_immutable'; END $$;
CREATE TRIGGER application_version_immutable
  BEFORE UPDATE OF id,app_id,version_label,artifact_digest,definition_json,created_at ON application_versions
  FOR EACH ROW EXECUTE FUNCTION reject_application_version_update();
CREATE FUNCTION enforce_application_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'app_revoked';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER application_revocation_final BEFORE UPDATE OF revoked_at ON application_versions
  FOR EACH ROW EXECUTE FUNCTION enforce_application_revocation();
