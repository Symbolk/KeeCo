-- 0224: workflow sub-task executions (T4 工作流执行闭环).
--
-- An agent's bound workflow is invocable as the workflow.task capability
-- (§6.3 "Agent 可调用的具名任务"). Each tool dispatch creates ONE tracked
-- workflow_executions row — the same production table, so sub-tasks share
-- the claim/reconcile/cancel machinery instead of a parallel ledger:
--
--   parent_run_id  the dispatching agent-runtime run id ('' = not a sub-task;
--                  every pre-existing row keeps its historical '')
--   delivery_key   sub-task idempotency key `agent-task:{parentRunId}:{callId}`
--                  reuses the 0160 unique partial index: a retried attempt or
--                  a replayed dispatch converges to the SAME execution row.
--
-- No historical SQL is modified; the column is defaulted and backfill-free
-- (rows with '' are exactly the non-sub-task rows).

ALTER TABLE workflow_executions
  ADD COLUMN IF NOT EXISTS parent_run_id text NOT NULL DEFAULT '';

-- Sub-task observability + the per-parent count guard (max sub-tasks per
-- run refuse with workflow_task_limit_exceeded rather than unbounded fan-out).
CREATE INDEX IF NOT EXISTS workflow_executions_parent_run_idx
  ON workflow_executions (tenant_id, parent_run_id)
  WHERE parent_run_id <> '';
