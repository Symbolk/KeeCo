-- A Document commit and its resource-projection work are one transaction.
-- The catalog is derived state; this queue never authorizes Document access.
CREATE TABLE document_resource_projection_jobs (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  document_id text NOT NULL,
  version bigint NOT NULL,
  available_at timestamptz NOT NULL DEFAULT now(),
  failures bigint NOT NULL DEFAULT 0,
  last_error text,
  PRIMARY KEY (tenant_id, owner_user_id, document_id, version),
  FOREIGN KEY (tenant_id, owner_user_id, document_id, version)
    REFERENCES document_revisions (tenant_id, owner_user_id, document_id, version)
    ON DELETE CASCADE
);
CREATE INDEX document_resource_projection_ready
  ON document_resource_projection_jobs (available_at, tenant_id, owner_user_id, document_id, version);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON document_resource_projection_jobs
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();

CREATE FUNCTION enqueue_document_resource_projection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO document_resource_projection_jobs (tenant_id, owner_user_id, document_id, version)
    VALUES (NEW.tenant_id, NEW.owner_user_id, NEW.document_id, NEW.version);
  RETURN NEW;
END;
$$;
CREATE TRIGGER enqueue_document_resource_projection AFTER INSERT ON document_revisions
  FOR EACH ROW EXECUTE FUNCTION enqueue_document_resource_projection();

-- Historical revisions predate this outbox. Queue only the latest missing
-- revision per referenced Document; old resource snapshots remain in history.
INSERT INTO document_resource_projection_jobs (tenant_id, owner_user_id, document_id, version)
  SELECT DISTINCT ON (d.tenant_id, d.owner_user_id, d.document_id)
    d.tenant_id, d.owner_user_id, d.document_id, d.version
  FROM document_revisions d
  JOIN collaboration_resources r
    ON r.tenant_id = d.tenant_id
   AND r.source_kind = 'document'
   AND r.source_id = d.document_id
   AND r.snapshot->>'sourceOwnerId' = d.owner_user_id
   AND (r.snapshot->'source'->>'version')::bigint < d.version
   AND r.snapshot->>'status' <> 'archived'
  ORDER BY d.tenant_id, d.owner_user_id, d.document_id, d.version DESC;
