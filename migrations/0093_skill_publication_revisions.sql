-- Stable references to exact Skill revisions; content digests alone do not
-- identify their owner or revocation lifecycle. No instruction bytes copied.
CREATE TABLE skill_publication_revisions (
  tenant_id text NOT NULL REFERENCES identity_tenants(id) ON DELETE CASCADE,
  revision_digest text NOT NULL CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  skill_id text NOT NULL,
  skill_revision_id text NOT NULL,
  source_digest text NOT NULL CHECK (source_digest ~ '^sha256:[0-9a-f]{64}$'),
  manifest_digest text NOT NULL CHECK (manifest_digest ~ '^sha256:[0-9a-f]{64}$'),
  entry_content_digest text NOT NULL CHECK (entry_content_digest ~ '^sha256:[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, revision_digest)
);
CREATE INDEX skill_publication_revisions_source
  ON skill_publication_revisions (tenant_id, skill_revision_id);
CREATE TRIGGER skill_publication_revisions_purge_barrier
  BEFORE INSERT OR UPDATE ON skill_publication_revisions
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
