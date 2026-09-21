-- P12c batch 6 (b-4b): plugin definitions, provider revisions and candidate
-- plugin resolutions (legacy migrations 0145 + 0282 + 0345 terminal shape,
-- platform style with single-column id keys and RESTRICT foreign keys).
--   plugin_definitions         — tenant-free immutable content, digest-addressed
--   plugin_provider_revisions  — tenant-scoped provider pins; UNIQUE(tenant,digest)
--   plugin_resolutions         — UNIQUE(tenant,candidate,binding) = resolve idempotency
-- Provider revocations arrive with the P10 plugin projection plane; the
-- revoked flag is carried on the snapshot read path until then.
CREATE TABLE plugin_definitions (
  id text PRIMARY KEY,
  key text NOT NULL,
  interface_schema_digest text NOT NULL,
  operations jsonb NOT NULL,
  revision_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (revision_digest),
  CHECK (key ~ '^[a-z0-9][a-z0-9_-]{0,127}$'),
  CHECK (interface_schema_digest ~ '^sha256:[0-9a-f]{64}$'
         AND interface_schema_digest !~ '^sha256:0{64}$'),
  CHECK (jsonb_typeof(operations) = 'array'),
  CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$' AND revision_digest !~ '^sha256:0{64}$')
);

CREATE INDEX plugin_definitions_key ON plugin_definitions (key, created_at, id);

CREATE TABLE plugin_provider_revisions (
  tenant_id text NOT NULL,
  id text NOT NULL,
  plugin_definition_id text NOT NULL REFERENCES plugin_definitions (id) ON DELETE RESTRICT,
  source_id text NOT NULL,
  source_revision_id text NOT NULL,
  source_revision_digest text NOT NULL,
  provider_kind text NOT NULL,
  provider_protocol text NOT NULL,
  snapshot jsonb NOT NULL,
  revision_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, revision_digest),
  CHECK (provider_kind IN ('platform', 'package', 'skill', 'agent')),
  CHECK (provider_protocol IN ('builtin', 'http', 'mcp', 'agent')),
  CHECK (
    (provider_kind = 'platform' AND provider_protocol IN ('builtin', 'mcp'))
    OR (provider_kind = 'package' AND provider_protocol IN ('http', 'mcp'))
    OR (provider_kind = 'skill' AND provider_protocol = 'builtin')
    OR (provider_kind = 'agent' AND provider_protocol = 'agent')
  ),
  CHECK (source_revision_digest ~ '^sha256:[0-9a-f]{64}$'
         AND source_revision_digest !~ '^sha256:0{64}$'),
  CHECK (jsonb_typeof(snapshot) = 'object'),
  CHECK (octet_length(snapshot::text) BETWEEN 2 AND 1048576),
  CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$' AND revision_digest !~ '^sha256:0{64}$')
);

CREATE TABLE plugin_resolutions (
  tenant_id text NOT NULL,
  id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  candidate_id text NOT NULL REFERENCES agent_candidates (id) ON DELETE RESTRICT,
  binding_id text NOT NULL,
  provider_revision_id text NOT NULL,
  snapshot jsonb NOT NULL,
  resolution_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, candidate_id, binding_id),
  UNIQUE (tenant_id, resolution_digest),
  CONSTRAINT plugin_resolutions_provider_fk
    FOREIGN KEY (tenant_id, provider_revision_id)
    REFERENCES plugin_provider_revisions (tenant_id, id) ON DELETE RESTRICT,
  CHECK (binding_id ~ '^[a-z0-9][a-z0-9_-]{0,127}$'),
  CHECK (jsonb_typeof(snapshot) = 'object'),
  CHECK (octet_length(snapshot::text) BETWEEN 2 AND 1048576),
  CHECK (resolution_digest ~ '^sha256:[0-9a-f]{64}$' AND resolution_digest !~ '^sha256:0{64}$')
);

CREATE INDEX plugin_resolutions_candidate
  ON plugin_resolutions (tenant_id, candidate_id, binding_id);

COMMENT ON TABLE plugin_resolutions IS
  'Sealed candidate plugin bindings; UNIQUE(tenant,candidate,binding) makes resolution idempotent and conflicting content a 409.';
