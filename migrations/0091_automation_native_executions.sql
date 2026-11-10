-- The Run ledger owns execution; legacy execution rows are protocol identities.
-- Keep pre-migration history intact without claiming that it ran natively.
ALTER TABLE agent_executions
  ADD COLUMN native_run_id text REFERENCES agent_runs(id),
  ADD COLUMN automation_run_id text REFERENCES automation_runs(id),
  ADD COLUMN workspace_id text;
CREATE UNIQUE INDEX agent_executions_native_run ON agent_executions(native_run_id)
  WHERE native_run_id IS NOT NULL;
CREATE UNIQUE INDEX agent_executions_automation_run ON agent_executions(automation_run_id)
  WHERE automation_run_id IS NOT NULL;
