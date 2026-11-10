-- 0037_execution_binding.sql — E01 真实执行绑定持久化
--
-- agent_runs.binding: the sealed execution-binding/v1 JSON (principal, agent
--   installation/release/revision pin, model semantics, tools, skills, budget,
--   target requirements, closureDigest) persisted ATOMICALLY with the run row
--   — a run is claimable only with its binding (the service refuses
--   dispatch on a missing/drifting binding; legacy binding-less rows are
--   quarantined by recovery, never auto-resumed in authenticated production).
-- collaboration_runs.principal: the submitting principal persisted with the
--   outer run so retry/waiting_input/resume/rewind/branch-rebuild and crash
--   recovery inherit the ORIGINAL identity without a Cookie or process Map.
--
-- Forward-only; both columns nullable for pre-existing rows. No secrets: the
-- binding deliberately excludes model credentials (rotation ≠ drift).

ALTER TABLE agent_runs
  ADD COLUMN IF NOT EXISTS binding jsonb NULL;

ALTER TABLE collaboration_runs
  ADD COLUMN IF NOT EXISTS principal jsonb NULL;
