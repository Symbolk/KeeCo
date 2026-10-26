CREATE TABLE automation_change_cursors (
  task_id TEXT PRIMARY KEY REFERENCES automation_tasks(id) ON DELETE CASCADE,
  definition_digest TEXT NOT NULL,
  cursor TEXT NOT NULL
);
