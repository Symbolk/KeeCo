-- Immutable, non-secret model semantics selected for Agent publication.
-- Current model authorization is still required to capture or resolve a revision.
CREATE TABLE model_publication_revisions (
  tenant_id text NOT NULL REFERENCES identity_tenants(id) ON DELETE CASCADE,
  revision_digest text NOT NULL CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  catalog_id text NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, revision_digest)
);
CREATE INDEX model_publication_revisions_catalog_idx
  ON model_publication_revisions (tenant_id, catalog_id);
