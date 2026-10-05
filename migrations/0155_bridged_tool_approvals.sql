-- 0155_bridged_tool_approvals.sql
-- P11 (V94 审批继续): durable approval rows for the bridge loop's `ask`
-- decisions.
--
-- The legacy approvals surface lives on run_calls.approval and only the
-- legacy ledger loop writes it. Bridged (harness) runs execute tools inside
-- the DSH loop, whose `ask` decisions previously degraded to deny — the
-- runtime approval seam (`ctx.get('approval')`) had no KeeCo service behind
-- it. This table IS that backing store:
--
--   request  — the bridge records one pending row per (run_id, call_id)
--              under its live writer fence, with a bounded expires_at (the
--              durable approval upper bound that survives restarts);
--   continue — a decision made during a holder crash applies to the NEXT
--              holder's re-execution: same (run_id, call_id) + same
--              arguments digest replays the decided row instead of
--              re-asking;
--   converge — terminal runs flip their pending rows to 'cancelled'
--              (no decision can apply anymore); expiry is evaluated against
--              the database clock.
--
-- Additive only; no existing table is touched. The legacy run_calls
-- approval column keeps serving legacy-loop runs unchanged — the two
-- surfaces merge at the API read layer, never in storage.

CREATE TABLE IF NOT EXISTS agent_run_tool_approvals (
  run_id TEXT NOT NULL,
  runtime_session_id TEXT NOT NULL,
  call_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  -- sha256 of the canonical arguments JSON: one (run_id, call_id) names one
  -- ask forever; changed arguments refuse the decision (stale-digest guard,
  -- mirroring the legacy surface's approvalDigest rule).
  arguments_digest TEXT NOT NULL,
  -- The projection payload for the approvals surface (canonical arguments
  -- JSON); NULL when the ask carried no arguments.
  arguments_json JSONB,
  -- Why the tool asked (the tool's own reason string), for the UI.
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  -- The holder fence that recorded the ask (audit; liveness stays the
  -- bridge hold's responsibility — a dead holder's row is still decidable,
  -- that is the continue semantic).
  writer_fence TEXT NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  decided_at TIMESTAMPTZ,
  decided_by TEXT,
  PRIMARY KEY (run_id, call_id)
);

-- Pending rows per run: the surface's actionable listing and the
-- terminal-run cancellation scan.
CREATE INDEX IF NOT EXISTS agent_run_tool_approvals_pending
  ON agent_run_tool_approvals (run_id)
  WHERE status = 'pending';
