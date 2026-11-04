-- Subordinate human connection choices. They never authorize execution or replace the Run ledger.
CREATE TABLE agent_run_connection_requests (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  call_id TEXT NOT NULL,
  binding_digest TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  details JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','selected','dismissed','expired','cancelled')),
  revision INTEGER NOT NULL DEFAULT 1,
  response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL,
  responded_at TIMESTAMPTZ,
  UNIQUE (run_id,call_id)
);
