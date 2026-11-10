-- P12c batch 6 (b-1): agent construction build plane — immutable run/IO
-- facts, step evidence, resolution items, source snapshots, artifact
-- revisions and candidate/source/artifact bindings. Source semantics: legacy
-- migrations 0143/0144/0146 with project_id collapsed into the tenant scope
-- (same convention as 0015/0016). Append-only tables are enforced by the
-- store port (no UPDATE/DELETE paths), matching the platform convention
-- instead of legacy trigger guards.
--   agent_source_snapshots               — content-addressed source provenance
--   agent_construction_runs              — run state machine + fence/lease
--   agent_construction_inputs            — immutable source input per run
--   agent_construction_outputs           — immutable conversion output per run
--   agent_construction_resolution_items  — append-only resolution facts
--   agent_construction_step_evidence     — append-only stage evidence
--   agent_candidate_sources              — run ↔ candidate ↔ snapshot binding
--   agent_artifact_revisions             — immutable executable artifact identity
--   agent_construction_artifacts         — run ↔ artifact revision binding
--   agent_candidate_artifacts            — candidate ↔ artifact revision binding
CREATE TABLE agent_source_snapshots (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  source_kind text NOT NULL,
  source_version text NOT NULL,
  provenance_digest text NOT NULL,
  content_digest text NOT NULL,
  diagnostic_codes jsonb NOT NULL DEFAULT '[]',
  retrieved_at timestamptz NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, agent_id, provenance_digest, content_digest),
  CHECK (source_kind IN ('native', 'git', 'oci', 'template')),
  CHECK (length(source_version) BETWEEN 1 AND 128),
  CHECK (provenance_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (content_digest ~ '^sha256:[0-9a-f]{64}$')
);

CREATE TABLE agent_construction_runs (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  status text NOT NULL,
  candidate_id text REFERENCES agent_candidates (id) ON DELETE RESTRICT,
  attempt_count bigint NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  fence_token bigint NOT NULL DEFAULT 0,
  last_error_code text,
  source_snapshot_id text REFERENCES agent_source_snapshots (id) ON DELETE RESTRICT,
  idempotency_key text,
  idempotency_fingerprint text,
  version bigint NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  CHECK (status IN (
    'accepted', 'fetching', 'parsing', 'converting', 'resolving_dependencies',
    'building_artifacts', 'validating', 'candidate_ready', 'succeeded',
    'needs_resolution', 'blocked', 'cancelled', 'failed_permanent'
  )),
  CHECK (attempt_count >= 0),
  CHECK (fence_token >= 0),
  CHECK (version >= 1),
  CHECK (last_error_code IS NULL OR length(last_error_code) BETWEEN 1 AND 128)
);

CREATE INDEX agent_construction_runs_agent
  ON agent_construction_runs (tenant_id, agent_id, created_at);

CREATE TABLE agent_construction_inputs (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  run_id text NOT NULL UNIQUE REFERENCES agent_construction_runs (id) ON DELETE RESTRICT,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  base_draft_version bigint NOT NULL,
  source_kind text NOT NULL,
  source_version text NOT NULL,
  source_payload jsonb NOT NULL,
  source_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (base_draft_version > 0),
  CHECK (source_kind IN ('native', 'git', 'oci', 'template')),
  CHECK (length(source_version) BETWEEN 1 AND 128),
  CHECK (jsonb_typeof(source_payload) = 'object'),
  CHECK (octet_length(source_payload::text) <= 1048576),
  CHECK (source_digest ~ '^sha256:[0-9a-f]{64}$')
);

CREATE TABLE agent_construction_outputs (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  run_id text NOT NULL UNIQUE REFERENCES agent_construction_runs (id) ON DELETE RESTRICT,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  source_snapshot_id text NOT NULL REFERENCES agent_source_snapshots (id) ON DELETE RESTRICT,
  adapter_kind text NOT NULL,
  adapter_version text NOT NULL,
  draft_spec jsonb NOT NULL,
  canonical_digest text,
  report jsonb NOT NULL,
  report_digest text NOT NULL,
  outcome text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (adapter_kind IN ('native', 'git', 'oci', 'template')),
  CHECK (length(adapter_version) BETWEEN 1 AND 128),
  CHECK (jsonb_typeof(draft_spec) = 'object'),
  CHECK (octet_length(draft_spec::text) <= 1048576),
  CHECK (canonical_digest IS NULL OR canonical_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (jsonb_typeof(report) = 'object'),
  CHECK (octet_length(report::text) <= 1048576),
  CHECK (report_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (outcome IN ('converted', 'needs_resolution'))
);

CREATE TABLE agent_construction_resolution_items (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  run_id text NOT NULL REFERENCES agent_construction_runs (id) ON DELETE RESTRICT,
  code text NOT NULL,
  path text NOT NULL,
  source_element_id text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(code) BETWEEN 1 AND 128 AND code ~ '^[A-Za-z][A-Za-z0-9_.-]*$'),
  CHECK (length(path) BETWEEN 1 AND 1024),
  CHECK (length(source_element_id) BETWEEN 1 AND 256),
  CHECK (length(message) BETWEEN 1 AND 1024)
);

CREATE INDEX agent_construction_resolution_run
  ON agent_construction_resolution_items (tenant_id, run_id);

CREATE TABLE agent_construction_step_evidence (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  run_id text NOT NULL REFERENCES agent_construction_runs (id) ON DELETE RESTRICT,
  stage text NOT NULL,
  outcome text NOT NULL,
  attempt bigint NOT NULL,
  fence_token bigint NOT NULL,
  input_digest text NOT NULL,
  output_digest text NOT NULL,
  reason_codes jsonb NOT NULL DEFAULT '[]',
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CHECK (stage IN (
    'accepted', 'fetching', 'parsing', 'converting', 'resolving_dependencies',
    'building_artifacts', 'validating', 'candidate_ready', 'succeeded',
    'needs_resolution', 'blocked', 'cancelled', 'failed_permanent'
  )),
  CHECK (outcome IN (
    'completed', 'not_required', 'needs_resolution', 'blocked', 'failed_permanent'
  )),
  CHECK (attempt > 0),
  CHECK (fence_token > 0),
  CHECK (input_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (output_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (jsonb_typeof(reason_codes) = 'array')
);

CREATE INDEX agent_construction_step_run
  ON agent_construction_step_evidence (tenant_id, run_id, occurred_at);

CREATE TABLE agent_candidate_sources (
  tenant_id text NOT NULL,
  run_id text NOT NULL REFERENCES agent_construction_runs (id) ON DELETE RESTRICT,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  candidate_id text NOT NULL UNIQUE REFERENCES agent_candidates (id) ON DELETE RESTRICT,
  source_snapshot_id text NOT NULL REFERENCES agent_source_snapshots (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, run_id)
);

CREATE TABLE agent_artifact_revisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  source_kind text NOT NULL,
  source_revision text NOT NULL,
  source_digest text NOT NULL,
  build_request_digest text NOT NULL,
  build_plan_digest text NOT NULL,
  artifact_reference text NOT NULL,
  artifact_digest text NOT NULL,
  -- text (not jsonb): the manifest digest commits to exact bytes
  runtime_manifest text NOT NULL,
  manifest_digest text NOT NULL,
  evidence jsonb NOT NULL,
  inspection_checks jsonb NOT NULL,
  policy_revision text NOT NULL,
  environment_fingerprint text NOT NULL,
  builder_identity text NOT NULL,
  revision_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, revision_digest),
  UNIQUE (tenant_id, build_request_digest),
  CHECK (source_kind IN ('git', 'oci')),
  CHECK (source_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (build_request_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (build_plan_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (artifact_reference ~ '^[^[:space:]@]+@sha256:[0-9a-f]{64}$'),
  CHECK (artifact_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (split_part(artifact_reference, '@', 2) = artifact_digest),
  CHECK (octet_length(runtime_manifest) BETWEEN 2 AND 1048576),
  CHECK (manifest_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (jsonb_typeof(evidence) = 'object'),
  CHECK (jsonb_typeof(inspection_checks) = 'array'),
  CHECK (length(policy_revision) BETWEEN 1 AND 256),
  CHECK (environment_fingerprint ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (length(builder_identity) BETWEEN 1 AND 256),
  CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (
    (source_kind = 'git' AND source_revision ~ '^([0-9a-f]{40}|[0-9a-f]{64})$')
    OR
    (source_kind = 'oci' AND source_revision ~ '^sha256:[0-9a-f]{64}$')
  )
);

CREATE TABLE agent_construction_artifacts (
  tenant_id text NOT NULL,
  run_id text NOT NULL REFERENCES agent_construction_runs (id) ON DELETE RESTRICT,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  build_request_digest text NOT NULL,
  artifact_revision_id text NOT NULL REFERENCES agent_artifact_revisions (id) ON DELETE RESTRICT,
  artifact_revision_digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, run_id),
  CHECK (build_request_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (artifact_revision_digest ~ '^sha256:[0-9a-f]{64}$')
);

CREATE TABLE agent_candidate_artifacts (
  tenant_id text NOT NULL,
  candidate_id text NOT NULL REFERENCES agent_candidates (id) ON DELETE RESTRICT,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  artifact_revision_id text NOT NULL REFERENCES agent_artifact_revisions (id) ON DELETE RESTRICT,
  artifact_revision_digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, candidate_id),
  CHECK (artifact_revision_digest ~ '^sha256:[0-9a-f]{64}$')
);
