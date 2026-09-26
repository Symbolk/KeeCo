-- A published composition retains the exact ArtifactService records that
-- contain its executable packages. Old publications remain rollback targets.
CREATE TABLE plugin_composition_artifact_pins (
  publication_id text NOT NULL REFERENCES plugin_composition_publications(publication_id),
  name text NOT NULL,
  tenant_id text NOT NULL,
  artifact_id text NOT NULL REFERENCES artifacts(id),
  digest text NOT NULL CHECK (digest ~ '^sha256:[0-9a-f]{64}$'),
  PRIMARY KEY (publication_id, name)
);
CREATE INDEX plugin_composition_artifact_pins_artifact
  ON plugin_composition_artifact_pins (artifact_id);

CREATE FUNCTION reject_published_plugin_artifact_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM plugin_composition_artifact_pins pin
    WHERE pin.artifact_id = OLD.id
  ) AND (
    NEW.status <> 'available' OR NEW.digest IS DISTINCT FROM OLD.digest
    OR NEW.blob_key IS DISTINCT FROM OLD.blob_key
    OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
  ) THEN
    RAISE EXCEPTION 'published plugin artifact % must remain available', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER published_plugin_artifact_retention
  BEFORE UPDATE ON artifacts
  FOR EACH ROW EXECUTE FUNCTION reject_published_plugin_artifact_change();
