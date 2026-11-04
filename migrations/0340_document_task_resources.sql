-- Preserve historical task grants and allow independent document decisions.
ALTER TABLE capability_task_delegations ADD COLUMN resource_key text NOT NULL DEFAULT '';
ALTER TABLE capability_task_delegations
  DROP CONSTRAINT capability_task_delegations_run_id_executor_key_capability_key;
ALTER TABLE capability_task_delegations
  ADD UNIQUE(run_id,executor_key,capability,resource_key);
