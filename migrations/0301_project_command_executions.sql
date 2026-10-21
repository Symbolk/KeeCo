CREATE TABLE project_command_executions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  run_id TEXT,
  call_id TEXT,
  request_digest TEXT NOT NULL,
  record JSONB NOT NULL,
  UNIQUE (run_id, call_id),
  CHECK ((run_id IS NULL) = (call_id IS NULL))
);
CREATE INDEX project_command_executions_recent ON project_command_executions(tenant_id, project_id, id DESC);
