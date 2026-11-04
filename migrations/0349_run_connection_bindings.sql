-- Run-owned immutable resource references; authorization remains live.
CREATE TABLE IF NOT EXISTS agent_run_connections (
  run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  connector_id TEXT NOT NULL,
  binding_digest TEXT NOT NULL,
  selection JSONB NOT NULL,
  PRIMARY KEY (run_id, connector_id)
);
