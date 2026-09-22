-- Manual request keys cannot consume an automatic source-version receipt.
ALTER TABLE collaboration_resource_commands ADD COLUMN command_kind text NOT NULL DEFAULT 'manual'
  CHECK (command_kind IN ('manual', 'automatic'));
ALTER TABLE collaboration_resource_commands DROP CONSTRAINT collaboration_resource_commands_pkey;
ALTER TABLE collaboration_resource_commands ADD PRIMARY KEY (tenant_id, collaboration_id, actor_id, command_kind, request_id);

-- Derived-catalog repair work is committed with the real outer terminal state.
-- This is not execution authority and never replays a model or tool operation.
CREATE UNIQUE INDEX collaboration_runs_tenant_id_key ON collaboration_runs (tenant_id, id);
CREATE TABLE collaboration_resource_projection_jobs (
  tenant_id text NOT NULL,
  run_id text PRIMARY KEY,
  run_version bigint NOT NULL,
  available_at timestamptz NOT NULL DEFAULT now(),
  failures bigint NOT NULL DEFAULT 0,
  last_error text,
  FOREIGN KEY (tenant_id, run_id) REFERENCES collaboration_runs (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX collaboration_resource_projection_ready ON collaboration_resource_projection_jobs (available_at,run_id);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON collaboration_resource_projection_jobs
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE FUNCTION enqueue_collaboration_resource_projection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('succeeded','partial','failed','cancelled') AND NEW.principal->>'subjectKind'='user' THEN
    INSERT INTO collaboration_resource_projection_jobs (tenant_id,run_id,run_version)
      VALUES (NEW.tenant_id,NEW.id,NEW.version)
      ON CONFLICT (run_id) DO UPDATE SET run_version=EXCLUDED.run_version,available_at=now(),failures=0,last_error=NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER enqueue_resource_projection AFTER INSERT OR UPDATE OF status,version ON collaboration_runs
  FOR EACH ROW EXECUTE FUNCTION enqueue_collaboration_resource_projection();
INSERT INTO collaboration_resource_projection_jobs (tenant_id,run_id,run_version)
  SELECT tenant_id,id,version FROM collaboration_runs
  WHERE status IN ('succeeded','partial','failed','cancelled') AND principal->>'subjectKind'='user';
