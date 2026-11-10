-- DSH run execution authority (handoff §28.3 F02.1): persist, on the run
-- row itself, which loop may advance a submission. `execution_kind = 'dsh'`
-- means the run is claimable ONLY through the bridge's atomic claim
-- (pending → running + session writer fence in one transaction); the legacy
-- dispatch loop, recovery, and active-run scans exclude such rows at the
-- SQL level, so no cross-process in-memory map decides exclusivity.
--
-- Additive only (§13.3.2). Existing rows keep the identity they were
-- actually served under — the legacy loop — because a row that already ran
-- under the old loop must not silently change authority mid-flight; only
-- submissions made by upgraded code seal 'dsh'. NULL therefore reads as
-- 'legacy' forever and the column stays nullable: an un-upgraded process
-- inserting during a rolling upgrade still writes rows the old loop serves,
-- rather than failing its insert (the mixed-version window itself is gated
-- by the publication/owner admission protocol, §13.3.6).

ALTER TABLE agent_runs
  ADD COLUMN IF NOT EXISTS execution_kind TEXT;

-- Explicit default interpretation for every pre-existing row (§13.3.2):
-- NULL/absent = 'legacy'; backfill makes the dominant case queryable.
UPDATE agent_runs SET execution_kind = 'legacy' WHERE execution_kind IS NULL;

-- The bridge's adoption scan (F01 startup recovery, F02 legitimate
-- queueing): pending 'dsh' runs awaiting a generation that can serve their
-- sealed publication — created_at-ordered, cheap to poll.
CREATE INDEX IF NOT EXISTS agent_runs_bridge_adoptable
  ON agent_runs (created_at)
  WHERE execution_kind = 'dsh' AND status = 'pending';

-- The legacy loop's durable exclusion predicate: any run with a session
-- mapping row (live OR released) is permanently bridge-authority — a
-- bridged run never falls back to the old loop (§28.3: 旧 Run 仅按明确兼容
-- 身份进入旧路径).
CREATE INDEX IF NOT EXISTS agent_session_mappings_run
  ON agent_session_mappings (run_id);
