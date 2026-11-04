-- Only the accepting runtime stamps new runs. Historical unbound runs are not backfilled.
CREATE TABLE IF NOT EXISTS agent_run_connection_protocols (
  run_id TEXT PRIMARY KEY REFERENCES agent_runs(id) ON DELETE CASCADE,
  version TEXT NOT NULL CHECK (version = 'run-connection/v1')
);
