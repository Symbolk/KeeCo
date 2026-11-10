-- P12b: admission / release lifecycle — append-only candidates, attested
-- digest-chained decisions, idempotent releases and revocations, and tenant
-- installations pinning a release. Source semantics: legacy agent lifecycle.go
-- / policy.go / execution.go. Revisions minted by approval carry
-- candidate_id/decision_id into the P12a append-only agent_revisions table.
--   agent_candidates            — one row per distinct candidate digest
--   agent_admission_decisions   — append-only; revocation supersedes approval
--   agent_releases              — UNIQUE(tenant,agent,revision,channel) = publish idempotency
--   agent_release_revocations   — UNIQUE(release_id) = revoke idempotency
--   agent_installations         — one row per (tenant, agent); CAS version
CREATE TABLE agent_candidates (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  canonical_spec jsonb NOT NULL,
  behavior_digest text NOT NULL,
  candidate_digest text NOT NULL,
  compiler_version text NOT NULL,
  required_suites jsonb NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, agent_id, candidate_digest),
  CHECK (behavior_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (candidate_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (jsonb_array_length(required_suites) > 0)
);

CREATE INDEX agent_candidates_agent ON agent_candidates (tenant_id, agent_id, created_at);

CREATE TABLE agent_admission_decisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  candidate_id text NOT NULL REFERENCES agent_candidates (id) ON DELETE RESTRICT,
  candidate_digest text NOT NULL,
  evidence_set_digest text NOT NULL,
  waiver_set_digest text NOT NULL,
  policy_revision text NOT NULL,
  outcome text NOT NULL,
  reason_codes jsonb NOT NULL,
  decision_digest text NOT NULL,
  attestation_key_id text NOT NULL,
  attestation text NOT NULL,
  supersedes_decision_id text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, decision_digest),
  CHECK (outcome IN ('approved', 'denied', 'revoked')),
  CHECK (candidate_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (evidence_set_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (waiver_set_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (decision_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (outcome <> 'revoked' OR supersedes_decision_id IS NOT NULL)
);

CREATE INDEX agent_decisions_candidate
  ON agent_admission_decisions (tenant_id, candidate_id, created_at);

CREATE TABLE agent_releases (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  revision_id text NOT NULL REFERENCES agent_revisions (id) ON DELETE RESTRICT,
  revision_digest text NOT NULL,
  channel text NOT NULL,
  release_notes text NOT NULL DEFAULT '',
  rollout_constraints jsonb NOT NULL DEFAULT '[]',
  release_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, agent_id, revision_id, channel),
  CHECK (channel IN ('stable', 'beta', 'canary')),
  CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (release_digest ~ '^sha256:[0-9a-f]{64}$')
);

CREATE INDEX agent_releases_agent ON agent_releases (tenant_id, agent_id, created_at);

CREATE TABLE agent_release_revocations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  release_id text NOT NULL REFERENCES agent_releases (id) ON DELETE RESTRICT,
  reason_code text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (release_id),
  CHECK (length(reason_code) > 0 AND length(reason_code) <= 128)
);

-- One installation row per (tenant, agent); uninstall is a status tombstone.
CREATE TABLE agent_installations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  release_id text NOT NULL REFERENCES agent_releases (id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'installed',
  version bigint NOT NULL DEFAULT 1,
  installed_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  uninstalled_at timestamptz,
  UNIQUE (tenant_id, agent_id),
  CHECK (status IN ('installed', 'uninstalled')),
  CHECK (version >= 1)
);
