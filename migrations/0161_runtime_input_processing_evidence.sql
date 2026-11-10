-- Correct 0153's delivery->processing promotion without changing applied history.
-- Retain the old timestamp for audit. Runtime derives proof from Session turns.
ALTER TABLE agent_run_inputs
  ADD COLUMN IF NOT EXISTS legacy_processed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS processed_event_seq INTEGER;
UPDATE agent_run_inputs SET legacy_processed_at = processed_at, processed_at = NULL
  WHERE processed_event_seq IS NULL AND processed_at IS NOT NULL;
COMMENT ON COLUMN agent_run_inputs.processed_event_seq IS
  'Session seq of a real completed turn that claimed this input; delivery/acceptance alone is not completion';
