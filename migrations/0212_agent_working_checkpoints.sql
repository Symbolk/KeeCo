-- Disposable projection of authoritative execution facts, not driver checkpoints or authority.
CREATE TABLE agent_working_checkpoints (
  run_id text PRIMARY KEY REFERENCES agent_runs(id) ON DELETE CASCADE,
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  -- A content-free tombstone preserves CAS revision across deletion/rebuild (no ABA).
  data jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_working_checkpoints_scope ON agent_working_checkpoints(tenant_id, workspace_id);
