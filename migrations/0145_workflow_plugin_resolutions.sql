-- Workflow candidates seal the same provider revisions as Agent candidates,
-- with a typed Workflow owner and candidate foreign key. A separate child
-- table keeps both candidate references enforced by PostgreSQL.
ALTER TABLE workflow_candidates
  ADD CONSTRAINT workflow_candidates_owner_ref UNIQUE (tenant_id, workflow_id, id);

CREATE TABLE workflow_plugin_resolutions (
  tenant_id text NOT NULL,
  id text NOT NULL,
  workflow_id text NOT NULL,
  candidate_id text NOT NULL,
  binding_id text NOT NULL,
  provider_revision_id text NOT NULL,
  snapshot jsonb NOT NULL,
  resolution_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, candidate_id, binding_id),
  UNIQUE (tenant_id, resolution_digest),
  CONSTRAINT workflow_plugin_resolutions_candidate_fk
    FOREIGN KEY (tenant_id, workflow_id, candidate_id)
    REFERENCES workflow_candidates (tenant_id, workflow_id, id) ON DELETE RESTRICT,
  CONSTRAINT workflow_plugin_resolutions_provider_fk
    FOREIGN KEY (tenant_id, provider_revision_id)
    REFERENCES plugin_provider_revisions (tenant_id, id) ON DELETE RESTRICT,
  CHECK (binding_id ~ '^[a-z0-9][a-z0-9_-]{0,127}$'),
  CHECK (jsonb_typeof(snapshot) = 'object'),
  CHECK (octet_length(snapshot::text) BETWEEN 2 AND 1048576),
  CHECK (resolution_digest ~ '^sha256:[0-9a-f]{64}$'
         AND resolution_digest !~ '^sha256:0{64}$')
);

CREATE INDEX workflow_plugin_resolutions_candidate
  ON workflow_plugin_resolutions (tenant_id, candidate_id, binding_id);

ALTER TABLE workflow_runtime_revisions
  ADD COLUMN plugin_resolution_digests jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT workflow_runtime_plugin_digests_array
    CHECK (jsonb_typeof(plugin_resolution_digests) = 'array');
