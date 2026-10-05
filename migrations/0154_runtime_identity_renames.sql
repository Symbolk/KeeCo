-- 0154_runtime_identity_renames.sql
-- P09 (K05): physical identity renames for the local runtime —
--   dsh_session_id → runtime_session_id   (agent_session_mappings,
--                                           agent_session_logs,
--                                           agent_session_events)
--   dsh_call_id    → runtime_call_id      (agent_call_correlations)
--   execution_kind value 'dsh' → 'harness' (agent_runs; column keeps its name)
--
-- What does NOT change (deliberately):
--   * Persisted VALUES are not re-minted: session ids, call ids, dispatch
--     prefixes (`dsh:<session>:<slice>` — F04 replay asserts by that prefix),
--     receipts, correlations, and permission mappings keep their bytes. A
--     session stored as 'automation-<runId>' is still 'automation-<runId>'.
--   * JSON payloads (headers, events, run input) are untouched — no global
--     replace of user content, tool text, or model names. agent_session_logs
--     .header carries its own formatVersion (4, unchanged since the first PG
--     backend); decode rules live in code (validateSessionHeader /
--     assertVersion / KNOWN_SESSION_EVENT_TYPES fail-closed) and never depend
--     on the old module classes.
--   * Historical SQL files and the applied-migration ledger are untouched.
--
-- GATING: this migration rewrites live control rows and changes physical
-- names every running binary's SQL depends on. The storage runner therefore
-- refuses it on an established schema unless the operator passes
-- allowRuntimeIdentityRename (db migrate --allow-runtime-identity-rename),
-- mirroring the UUID v7 gate. Fresh schemas apply it normally. Deployment
-- order: stop API + worker writers → verified backup → migrate with the
-- flag → start the new build. See migrations/rollback/ for the reverse
-- script source; operation order in both file headers.
--
-- The P05 control-fact migration (0153: input_seq / accepted_at /
-- processed_at) and the P07 control facts (revisions, candidates, cleanup
-- tasks — 0138–0150) already landed; this file completes the P09 merge by
-- recording the combined format under versioned keeco.runtime metadata.

-- ---------------------------------------------------------------------------
-- 1. Column renames. PostgreSQL rewrites dependent index definitions,
--    primary keys, and FK metadata automatically; only the index NAMES that
--    carry the old vocabulary need an explicit rename (step 2).

ALTER TABLE agent_session_mappings RENAME COLUMN dsh_session_id TO runtime_session_id;
ALTER TABLE agent_session_logs RENAME COLUMN dsh_session_id TO runtime_session_id;
ALTER TABLE agent_session_events RENAME COLUMN dsh_session_id TO runtime_session_id;
ALTER TABLE agent_call_correlations RENAME COLUMN dsh_call_id TO runtime_call_id;

-- 2. Object names: the 0147 reverse-lookup unique index keeps its guarantee
--    under the runtime vocabulary (one session belongs to exactly one run).

ALTER INDEX agent_session_mappings_dsh_session RENAME TO agent_session_mappings_runtime_session;

-- 3. execution_kind target value: bridge authority is 'harness' from now on.
--    Bounded rewrite of bridged control rows only — idempotent, and NULL
--    stays NULL (NULL/'legacy' keep their established 0151 semantics: those
--    rows were served by the legacy loop and stay legacy forever).

UPDATE agent_runs SET execution_kind = 'harness' WHERE execution_kind = 'dsh';

-- 4. Partial-index predicates must be rebuilt for the new value: Postgres
--    maintains partial indexes through row updates, but the predicate itself
--    still names 'dsh'. Drop-then-create inside this transaction keeps the
--    adoption scan (F01.5) correct at all times.

DROP INDEX IF EXISTS agent_runs_bridge_adoptable;
CREATE INDEX agent_runs_bridge_adoptable
  ON agent_runs (created_at)
  WHERE execution_kind = 'harness' AND status = 'pending';

-- 5. Versioned keeco.runtime metadata: one durable record of the physical
--    identity format, so tooling can tell which vocabulary a schema speaks
--    without sniffing column names. identityVersion bumps on every future
--    change to this contract.

INSERT INTO keeco_metadata (key, value)
VALUES (
  'keeco.runtime',
  jsonb_build_object(
    'identityVersion', 1,
    'sessionColumn', 'runtime_session_id',
    'callColumn', 'runtime_call_id',
    'executionKind', 'harness',
    'sessionFormatVersion', 4,
    'inputConfirmation', 'input_seq/accepted_at/processed_at (0153)'
  )
)
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value, updated_at = now();
