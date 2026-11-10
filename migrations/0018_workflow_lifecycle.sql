-- P12c batch 4: workflow production chain — authoring snapshots, candidates
-- committing to a canonical behavior digest, recorded validation evidence,
-- append-only digest-chained admission decisions (approval mints into the
-- 0017 workflow_revisions table), idempotent releases/revocations, and minted
-- deployment/runtime revisions. Mirrors 0016 (agent lifecycle) invariants.
--   workflow_authoring_snapshots   — behavior+view digest pin per purpose
--   workflow_candidates            — one row per distinct candidate digest
--   workflow_validation_evidence   — append-only attested suite results
--   workflow_admission_decisions   — append-only; revocation supersedes approval
--   workflow_production_releases   — UNIQUE(tenant,workflow,revision,channel) = publish idempotency
--   workflow_release_revocations   — UNIQUE(release_id) = revoke idempotency
--   workflow_runtime_revisions     — minted deployment + runtime composition pins
CREATE TABLE workflow_authoring_snapshots (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  purpose text NOT NULL,
  behavior_digest text NOT NULL,
  view_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, workflow_id, purpose, behavior_digest, view_digest),
  CHECK (purpose IN ('admission', 'debug')),
  CHECK (behavior_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (view_digest ~ '^sha256:[0-9a-f]{64}$')
);

CREATE TABLE workflow_candidates (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  snapshot_id text NOT NULL REFERENCES workflow_authoring_snapshots (id) ON DELETE RESTRICT,
  canonical_spec jsonb NOT NULL,
  behavior_digest text NOT NULL,
  candidate_digest text NOT NULL,
  compiler_version text NOT NULL,
  schema_version text NOT NULL,
  required_suites jsonb NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, workflow_id, candidate_digest),
  CHECK (behavior_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (candidate_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (jsonb_array_length(required_suites) > 0)
);

CREATE INDEX workflow_candidates_workflow
  ON workflow_candidates (tenant_id, workflow_id, created_at);

CREATE TABLE workflow_validation_evidence (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  candidate_id text NOT NULL REFERENCES workflow_candidates (id) ON DELETE RESTRICT,
  candidate_digest text NOT NULL,
  suite text NOT NULL,
  result text NOT NULL,
  reason_codes jsonb NOT NULL DEFAULT '[]',
  findings jsonb NOT NULL DEFAULT '[]',
  evidence_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, evidence_digest),
  CHECK (result IN ('passed', 'failed', 'inconclusive')),
  CHECK (candidate_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (evidence_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (length(suite) > 0 AND length(suite) <= 128)
);

CREATE INDEX workflow_evidence_candidate
  ON workflow_validation_evidence (tenant_id, candidate_id, created_at);

CREATE TABLE workflow_admission_decisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  candidate_id text NOT NULL REFERENCES workflow_candidates (id) ON DELETE RESTRICT,
  candidate_digest text NOT NULL,
  outcome text NOT NULL,
  reason_codes jsonb NOT NULL DEFAULT '[]',
  decision_digest text NOT NULL,
  supersedes_decision_id text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, decision_digest),
  CHECK (outcome IN ('approved', 'denied', 'revoked')),
  CHECK (candidate_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (decision_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (outcome <> 'revoked' OR supersedes_decision_id IS NOT NULL)
);

CREATE INDEX workflow_decisions_candidate
  ON workflow_admission_decisions (tenant_id, candidate_id, created_at);

CREATE TABLE workflow_production_releases (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  revision_id text NOT NULL REFERENCES workflow_revisions (id) ON DELETE RESTRICT,
  revision_digest text NOT NULL,
  channel text NOT NULL,
  release_notes text NOT NULL DEFAULT '',
  rollout_constraints jsonb NOT NULL DEFAULT '[]',
  environment_id text NOT NULL,
  execution_mode text,
  provider_id text,
  external_route_ref text,
  release_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, workflow_id, revision_id, channel),
  CHECK (channel IN ('stable', 'beta', 'canary')),
  CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (release_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (length(environment_id) > 0 AND length(environment_id) <= 256),
  CHECK (execution_mode IS NULL OR execution_mode IN ('auto', 'sandbox', 'platform', 'external'))
);

CREATE INDEX workflow_releases_workflow
  ON workflow_production_releases (tenant_id, workflow_id, created_at);

CREATE TABLE workflow_release_revocations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  release_id text NOT NULL REFERENCES workflow_production_releases (id) ON DELETE RESTRICT,
  reason_code text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (release_id),
  CHECK (length(reason_code) > 0 AND length(reason_code) <= 128)
);

-- Minted atomically with a release: the deployment pin and the runtime
-- composition pin are 1:1 with the runtime revision in this platform.
CREATE TABLE workflow_runtime_revisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  release_id text NOT NULL REFERENCES workflow_production_releases (id) ON DELETE RESTRICT,
  revision_id text NOT NULL REFERENCES workflow_revisions (id) ON DELETE RESTRICT,
  revision_digest text NOT NULL,
  deployment_revision_id text NOT NULL,
  deployment_revision_digest text NOT NULL,
  plan_digest text NOT NULL,
  revision_digest_value text NOT NULL,
  composition_revision_id text NOT NULL,
  composition_revision_digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, revision_digest_value),
  UNIQUE (release_id),
  CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (deployment_revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (plan_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (revision_digest_value ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (composition_revision_digest ~ '^sha256:[0-9a-f]{64}$')
);

CREATE INDEX workflow_runtime_revisions_workflow
  ON workflow_runtime_revisions (tenant_id, workflow_id, created_at);
