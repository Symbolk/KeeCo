CREATE TABLE automation_tasks (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  definition jsonb NOT NULL,
  definition_digest text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  enabled boolean NOT NULL,
  next_due_at timestamptz,
  last_run_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (tenant_id,owner_user_id,id)
);
CREATE INDEX automation_tasks_owner ON automation_tasks(tenant_id,owner_user_id,created_at,id) WHERE deleted_at IS NULL;
CREATE INDEX automation_tasks_due ON automation_tasks(next_due_at,id) WHERE enabled AND deleted_at IS NULL;
CREATE TABLE automation_write_receipts (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  idempotency_key text NOT NULL,
  request_digest text NOT NULL,
  task_id text NOT NULL,
  PRIMARY KEY (tenant_id,owner_user_id,idempotency_key),
  FOREIGN KEY (tenant_id,owner_user_id,task_id) REFERENCES automation_tasks(tenant_id,owner_user_id,id)
);
CREATE TABLE automation_runs (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  task_id text NOT NULL,
  status text NOT NULL CHECK(status IN ('pending','running','succeeded','failed','skipped')),
  scheduled_at timestamptz NOT NULL,
  input jsonb NOT NULL,
  prepared jsonb,
  agent_execution_id text,
  reason text,
  fence bigint NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  lease_until timestamptz,
  available_at timestamptz NOT NULL,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL,
  FOREIGN KEY (tenant_id,owner_user_id,task_id) REFERENCES automation_tasks(tenant_id,owner_user_id,id),
  UNIQUE (task_id,scheduled_at)
);
CREATE INDEX automation_runs_due ON automation_runs(available_at,id) WHERE status IN ('pending','running');
CREATE INDEX automation_runs_owner ON automation_runs(tenant_id,owner_user_id,created_at,id);
CREATE TRIGGER automation_tasks_purge_barrier BEFORE INSERT OR UPDATE ON automation_tasks FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER automation_runs_purge_barrier BEFORE INSERT OR UPDATE ON automation_runs FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER automation_receipts_purge_barrier BEFORE INSERT OR UPDATE ON automation_write_receipts FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
