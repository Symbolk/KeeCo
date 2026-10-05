-- 0153_runtime_input_confirmation.sql
-- P05: durable input confirmation for run inputs (S01–S03).
--
-- Three states on agent_run_inputs, replacing the single `delivered_at` flag:
--   recorded   — identity + role + content + monotonic input_seq (P05 order)
--   accepted   — session_event_seq/accepted_at from the accept transaction
--                (user event + acceptance receipt committed together)
--   processed  — processed_at, written by the fenced acknowledgeInputProcessed
--
-- `delivered_at` is kept read-only for legacy rows: the migration backfills
-- processed_at from it, and reads surface it through the same helper, so a
-- pre-P05 delivery still counts as processed. New writes never touch it.
--
-- Additive only; applied history elsewhere is untouched.

ALTER TABLE agent_run_inputs
  ADD COLUMN IF NOT EXISTS input_seq INTEGER,
  ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS session_event_seq INTEGER,
  ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ;

-- Monotonic per-run order for existing rows (旧行补序规则): (created_at, input_id)
-- is the best available arrival order for the legacy window; new rows get
-- COALESCE(MAX(input_seq), 0) + 1 under the run row lock (run-ledger.ts).
WITH ranked AS (
  SELECT run_id, input_id,
         ROW_NUMBER() OVER (
           PARTITION BY run_id
           ORDER BY created_at, input_id
         ) AS next_seq
  FROM agent_run_inputs
)
UPDATE agent_run_inputs AS inputs
SET input_seq = ranked.next_seq
FROM ranked
WHERE inputs.run_id = ranked.run_id
  AND inputs.input_id = ranked.input_id
  AND inputs.input_seq IS NULL;

-- Pre-P05 delivery marks are business-processing receipts (the old
-- markInputDelivered wrote them after followup, unfenced but truthful for
-- their era); keep their meaning under the new vocabulary.
UPDATE agent_run_inputs
SET processed_at = delivered_at
WHERE delivered_at IS NOT NULL AND processed_at IS NULL;

ALTER TABLE agent_run_inputs
  ALTER COLUMN input_seq SET NOT NULL;

-- The real arrival order is unique per run — the hard backstop for the
-- lock-guarded MAX(input_seq)+1 assignment.
CREATE UNIQUE INDEX IF NOT EXISTS agent_run_inputs_run_seq_key
  ON agent_run_inputs (run_id, input_seq);

-- One input idempotently joins at most one session event; NULLs (legacy
-- rows, not-yet-accepted inputs) never collide.
CREATE UNIQUE INDEX IF NOT EXISTS agent_run_inputs_run_session_event_key
  ON agent_run_inputs (run_id, session_event_seq)
  WHERE session_event_seq IS NOT NULL;
