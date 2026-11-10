-- P12c batch 6 (b-4c): immutable server-resolved configuration closure for
-- one agent revision candidate (legacy migration 0207, platform style).
-- UNIQUE(tenant_id, candidate_id) makes resolution idempotent; a different
-- closure for the same candidate is a 409 candidate_configuration_binding_conflict.
CREATE TABLE agent_candidate_configuration_resolutions (
  tenant_id text NOT NULL,
  id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  candidate_id text NOT NULL REFERENCES agent_candidates (id) ON DELETE RESTRICT,
  candidate_digest text NOT NULL,
  artifact_revision_id text NOT NULL,
  artifact_revision_digest text NOT NULL,
  closure_digest text NOT NULL,
  snapshot jsonb NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, candidate_id),
  CHECK (candidate_digest ~ '^sha256:[0-9a-f]{64}$' AND candidate_digest !~ '^sha256:0{64}$'),
  CHECK (artifact_revision_digest ~ '^sha256:[0-9a-f]{64}$'
         AND artifact_revision_digest !~ '^sha256:0{64}$'),
  CHECK (closure_digest ~ '^sha256:[0-9a-f]{64}$' AND closure_digest !~ '^sha256:0{64}$'),
  CHECK (jsonb_typeof(snapshot) = 'object'),
  CHECK (octet_length(snapshot::text) BETWEEN 2 AND 1048576)
);

CREATE INDEX agent_candidate_configuration_resolutions_agent
  ON agent_candidate_configuration_resolutions (tenant_id, agent_id, created_at DESC);

COMMENT ON TABLE agent_candidate_configuration_resolutions IS
  'Immutable server-resolved model/plugin/dependency/tool closure for one candidate; empty closures are persisted explicitly.';
