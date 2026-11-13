CREATE TABLE application_package_owners (
  owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, partition_id TEXT NOT NULL UNIQUE,
  PRIMARY KEY(owner_kind,owner_id), UNIQUE(owner_kind,owner_id,partition_id)
);
CREATE TABLE application_packages (
  id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
  package_digest TEXT NOT NULL, partition_id TEXT NOT NULL,
  generation_id TEXT NOT NULL, cipher_digest TEXT, cipher_size INTEGER,
  artifact_id TEXT, created_at TEXT NOT NULL,
  UNIQUE(owner_kind,owner_id,package_digest),
  FOREIGN KEY(owner_kind,owner_id,partition_id)
    REFERENCES application_package_owners(owner_kind,owner_id,partition_id),
  CHECK((cipher_digest IS NULL AND cipher_size IS NULL) OR
    (cipher_digest IS NOT NULL AND cipher_size>0)),
  CHECK(artifact_id IS NULL OR cipher_digest IS NOT NULL)
);
CREATE FUNCTION guard_application_package() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.artifact_id IS NOT NULL OR
    ROW(OLD.id,OLD.owner_kind,OLD.owner_id,OLD.package_digest,OLD.partition_id,OLD.created_at)
    IS DISTINCT FROM
    ROW(NEW.id,NEW.owner_kind,NEW.owner_id,NEW.package_digest,NEW.partition_id,NEW.created_at)
  THEN RAISE EXCEPTION 'app_package_immutable'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER application_package_immutable BEFORE UPDATE ON application_packages
FOR EACH ROW EXECUTE FUNCTION guard_application_package();
