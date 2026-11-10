-- 0154_runtime_identity_renames.down.sql (ROLLBACK SOURCE — not applied by
-- the forward-only runner; the runner only reads top-level NNNN_*.sql).
--
-- Reverse of 0154. KeeCo migrations are forward-only: this file is the
-- reviewed source an operator transcribes during a verified retreat to the
-- previous build, never an automated path. The applied-migration ledger row
-- for 0154 must be deleted in the SAME transaction, or the runner will
-- refuse every later migrate (checksum mismatch). The keeco.runtime metadata
-- row must be deleted with it, or tooling probes (KEECO-RUNTIME-MIGRATION-
-- DRILL §2) would read the vocabulary as renamed while the columns are back
-- to their pre-0154 names — proven by the P16 drill (2026-09-29).
--
-- VIABILITY PRECONDITION (proven by the P16 drill, 2026-09-29): this retreat
-- is only reversible while 0154 is the ledger HEAD. Later additive
-- migrations (0155+) have no down scripts; once they are applied, deleting
-- only the 0154 ledger row leaves lastApplied above 0154 and the runner
-- correctly refuses every re-application ('Cannot insert a historical
-- migration') — a retreat at a later head is one-way until a full restore.
--
-- OPERATION ORDER (upgrade and rollback share it):
--   1. Stop every API and worker process writing the shared ledger.
--   2. Take a verified backup (pg_dump of the schema at minimum).
--   3. Apply 0154 forward (db migrate --allow-runtime-identity-rename)
--      or transcribe this file's reverse statements.
--   4. Start the matching build — old binaries must never run against the
--      renamed schema (their SQL names dsh_session_id and would fail closed
--      on missing columns; that failure is the safety property, not a bug).
--
-- In-flight runs survive the rename unchanged: session mappings, stored
-- logs, event bytes, and receipts keep their values; a stopped writer's
-- lease expiry plus the startup recovery scan (F01.5) re-adopt them.

BEGIN;

ALTER INDEX agent_session_mappings_runtime_session
  RENAME TO agent_session_mappings_dsh_session;

DROP INDEX IF EXISTS agent_runs_bridge_adoptable;
CREATE INDEX agent_runs_bridge_adoptable
  ON agent_runs (created_at)
  WHERE execution_kind = 'dsh' AND status = 'pending';

UPDATE agent_runs SET execution_kind = 'dsh' WHERE execution_kind = 'harness';

ALTER TABLE agent_session_mappings RENAME COLUMN runtime_session_id TO dsh_session_id;
ALTER TABLE agent_session_logs RENAME COLUMN runtime_session_id TO dsh_session_id;
ALTER TABLE agent_session_events RENAME COLUMN runtime_session_id TO dsh_session_id;
ALTER TABLE agent_call_correlations RENAME COLUMN runtime_call_id TO dsh_call_id;

DELETE FROM keeco_schema_migrations WHERE name = '0154_runtime_identity_renames.sql';

-- Keep the vocabulary probe consistent with the restored columns (see header).
DELETE FROM keeco_metadata WHERE key = 'keeco.runtime';

COMMIT;
