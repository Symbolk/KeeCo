-- keeco-independent-migration
-- Old inputs still needed by overdue occurrences. Each edit interval needs at most one row.
CREATE TABLE automation_catchup_inputs (
  task_id text NOT NULL REFERENCES automation_tasks(id) ON DELETE CASCADE,
  through_at timestamptz NOT NULL,
  input jsonb NOT NULL,
  PRIMARY KEY (task_id, through_at)
);
