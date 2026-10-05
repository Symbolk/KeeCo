-- DSH dispatch closure (handoff §27 R04): writer lease semantics, dispatch
-- state machine, replayable receipt payloads, and persisted run inputs.
--
-- Every existing environment already applied 0146; this migration only adds
-- columns/tables so upgrades never rewrite applied history. Backfill rule:
-- an intent without a receipt is treated as external-unknown (the writer may
-- have crashed mid-dispatch) — blind retry is blocked, recovery must
-- reconcile. A session is owned by exactly one run: the reverse lookup
-- (dsh_session_id → run_id) the bridge trusts becomes a unique index.

ALTER TABLE agent_session_mappings
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ;

-- One DSH session belongs to exactly one KeeCo run (C10.3); the bridge
-- resolves run identity FROM the session id, so the reverse direction must
-- be enforced, not assumed (R04.1).
CREATE UNIQUE INDEX IF NOT EXISTS agent_session_mappings_dsh_session
  ON agent_session_mappings (dsh_session_id);

ALTER TABLE agent_call_correlations
  ADD COLUMN IF NOT EXISTS dispatch_state TEXT,
  ADD COLUMN IF NOT EXISTS writer_fence TEXT,
  ADD COLUMN IF NOT EXISTS kind TEXT;

-- Backfill: rows settled before the state column existed are completed;
-- unsettled rows cannot prove their external effect and stay blocked.
UPDATE agent_call_correlations
  SET dispatch_state = CASE WHEN receipt_recorded_at IS NOT NULL THEN 'completed' ELSE 'external-unknown' END,
      kind = 'model'
  WHERE dispatch_state IS NULL;

ALTER TABLE agent_call_correlations
  ALTER COLUMN dispatch_state SET NOT NULL,
  ALTER COLUMN kind SET NOT NULL;

CREATE INDEX IF NOT EXISTS agent_call_correlations_state
  ON agent_call_correlations (run_id, dispatch_state);

-- Persisted run inputs (R01.3): input identity is durable before delivery;
-- replay of an already-delivered input never re-triggers external calls.
CREATE TABLE IF NOT EXISTS agent_run_inputs (
  run_id TEXT NOT NULL,
  input_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  content TEXT NOT NULL,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, input_id)
);
