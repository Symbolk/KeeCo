-- P12c batch 6 (b-4d): immutable digest-addressed validation evidence for one
-- agent revision candidate (legacy 0147 + 0191 rename to agent_evidence,
-- platform style with RESTRICT foreign keys).
-- UNIQUE(tenant_id, candidate_id, evidence_digest) makes RecordEvidence
-- idempotent; a different binding for the same digest is a 409
-- evidence_binding_conflict. The snapshot jsonb is the closed authority
-- document; decode re-derives and compares the digest.
CREATE TABLE agent_evidence (
  tenant_id text NOT NULL,
  id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  candidate_id text NOT NULL REFERENCES agent_candidates (id) ON DELETE RESTRICT,
  candidate_digest text NOT NULL,
  suite text NOT NULL,
  executor text NOT NULL,
  environment_fingerprint text NOT NULL,
  policy_revision text NOT NULL,
  result text NOT NULL,
  payload_digest text NOT NULL,
  evidence_digest text NOT NULL,
  reason_codes jsonb NOT NULL,
  findings jsonb NOT NULL,
  expires_at timestamptz,
  snapshot jsonb NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, candidate_id, evidence_digest),
  CHECK (candidate_digest ~ '^sha256:[0-9a-f]{64}$' AND candidate_digest !~ '^sha256:0{64}$'),
  CHECK (environment_fingerprint ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (payload_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (evidence_digest ~ '^sha256:[0-9a-f]{64}$' AND evidence_digest !~ '^sha256:0{64}$'),
  CHECK (result IN ('passed', 'failed', 'inconclusive')),
  CHECK (result = 'passed' OR jsonb_array_length(findings) > 0),
  CHECK (jsonb_typeof(reason_codes) = 'array'),
  CHECK (jsonb_typeof(findings) = 'array'),
  CHECK (jsonb_typeof(snapshot) = 'object'),
  CHECK (octet_length(snapshot::text) BETWEEN 2 AND 1048576)
);

CREATE INDEX agent_evidence_list
  ON agent_evidence (tenant_id, agent_id, candidate_id, created_at, id);

COMMENT ON TABLE agent_evidence IS
  'Immutable digest-addressed validation suite outcomes for one candidate; failed/inconclusive results always carry findings.';
