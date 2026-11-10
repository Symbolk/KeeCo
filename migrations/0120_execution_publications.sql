-- 0120: Execution publications — the Cordis-native replacement for the legacy
-- in-flight plugin revision. A revision derives the NEXT publication from a
-- running execution's approved closure; in-flight executions keep their
-- sealed publication and run it to completion, never hot-swapped. Derivation
-- chains are append-only: binding rows are never rewritten, superseded rows
-- stay for audit, and every publication carries the E01 approval summary
-- (closure, capability versions, operation whitelist, generation) in the same
-- shape as call approvals (0089).

CREATE TABLE IF NOT EXISTS execution_publications (
  publication_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL,
  installation_id text NOT NULL,
  base_execution_id text NOT NULL,
  parent_publication_id text,
  generation integer NOT NULL CHECK (generation >= 1),
  binding jsonb NOT NULL,
  closure_digest text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'superseded')),
  approval jsonb,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT execution_publication_closure_digest_shape
    CHECK (closure_digest ~ '^sha256:[0-9a-f]{64}$'),
  CONSTRAINT execution_publication_approval_shape CHECK (
    approval IS NULL OR (
      jsonb_typeof(approval) = 'object'
      AND approval ?& ARRAY['requestDigest', 'status', 'requestedAt', 'decidedAt', 'decidedBy']
      AND approval->>'status' IN ('pending', 'approved', 'rejected')
      AND approval->>'requestDigest' ~ '^[a-f0-9]{64}$'
    )
  )
);

-- Trigger default selection: latest approved publication per installed agent.
CREATE INDEX IF NOT EXISTS execution_publications_agent_status_idx
  ON execution_publications (tenant_id, agent_id, installation_id, status, generation DESC);
-- Derivation chain lookup by base execution + status.
CREATE INDEX IF NOT EXISTS execution_publications_base_idx
  ON execution_publications (tenant_id, base_execution_id, status);
-- Self-referential chain walk (reproduce/rollback from any historical point).
CREATE INDEX IF NOT EXISTS execution_publications_parent_idx
  ON execution_publications (tenant_id, parent_publication_id);
