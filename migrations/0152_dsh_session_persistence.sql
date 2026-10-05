-- DSH session persistence (handoff §28.2 F01): the production durable
-- backend for DSH session logs. Additive only: two new tables, no existing
-- table touched, no data rewrite. Legacy runs never had session logs — the
-- adapter simply has no rows for them.
--
-- Written during development; NOT executed against any real database until
-- the unified verification phase (§0.2, §28.10).

-- One stored session per DSH session id: the immutable materialized header
-- (SessionHeader: id, format version, cwd, fork lineage, delegation depth),
-- the fork-inherited prefix cut (never part of the replayable log), and the
-- storage cursors (event_count = stored next-seq, revision = opaque change
-- token input). Lineage columns (tenant/run/publication) bind each log to
-- the mapping facts that created it, so cross-publication or cross-tenant
-- recovery refuses instead of silently grafting a foreign history.
--
-- Write ownership deliberately does NOT introduce a second independent owner
-- system (§28.2 F01.2): for run-bound sessions the stored writer_fence IS
-- the agent_session_mappings fence minted by claimQueuedRun (F02.1) and
-- every append/flush re-verifies mapping parity plus lease liveness — when
-- the Run writer is invalidated, the Session write dies with it. For
-- standalone sessions (sub-agent children with no run mapping) the row
-- carries its own minted fence and a lease renewed by handle activity.
CREATE TABLE IF NOT EXISTS agent_session_logs (
  dsh_session_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT '',
  run_id TEXT NOT NULL DEFAULT '',
  publication_id TEXT NOT NULL DEFAULT '',
  writer_fence TEXT NOT NULL,
  header JSONB NOT NULL,
  inherited_event_count INT NOT NULL DEFAULT 0,
  event_count INT NOT NULL DEFAULT 0,
  revision BIGINT NOT NULL DEFAULT 0,
  -- NULL lease = run-bound: ownership derives from agent_session_mappings.
  lease_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_session_logs_run
  ON agent_session_logs (run_id)
  WHERE run_id <> '';

-- The append-only event log, contiguous from seq 0, written transactionally
-- with the cursor update on agent_session_logs so a torn tail is impossible
-- and readers only ever observe whole committed batches.
CREATE TABLE IF NOT EXISTS agent_session_events (
  dsh_session_id TEXT NOT NULL,
  seq INT NOT NULL,
  event JSONB NOT NULL,
  PRIMARY KEY (dsh_session_id, seq)
);
