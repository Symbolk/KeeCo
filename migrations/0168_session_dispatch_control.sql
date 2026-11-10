-- Session control is a product fact. Runs remain the execution authority.
-- A paused session may accept queued input but cannot dispatch it until continue.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS dispatch_paused boolean NOT NULL DEFAULT false;

-- Recover delivery intents which were claimed before their Run was committed.
CREATE INDEX IF NOT EXISTS session_inputs_delivery_idx
  ON session_inputs (session_id, input_seq)
  WHERE status IN ('accepted', 'queued', 'attached');

-- Durable GenUI intent precedes execution; a crash retries the same downstream key.
ALTER TABLE surface_action_executions DROP CONSTRAINT IF EXISTS surface_action_executions_outcome_check;
ALTER TABLE surface_action_executions ADD CONSTRAINT surface_action_executions_outcome_check
  CHECK (outcome IN ('pending','accepted','duplicate','conflict','rejected'));
