-- Logical service ownership, not a host address, worker lease or credential.
-- NULL historical ownership is deliberately NOT backfilled to a live service.
CREATE FUNCTION keeco_execution_scope() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('keeco.execution_scope', true), '')
$$;
CREATE FUNCTION keeco_owns_execution(owner_scope text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT owner_scope IS NOT DISTINCT FROM keeco_execution_scope()
$$;

ALTER TABLE sessions ADD COLUMN execution_scope text;
ALTER TABLE agent_runs ADD COLUMN execution_scope text;
ALTER TABLE workflow_executions ADD COLUMN execution_scope text;
ALTER TABLE automation_tasks ADD COLUMN execution_scope text;
ALTER TABLE automation_runs ADD COLUMN execution_scope text;
ALTER TABLE channel_outbound_messages ADD COLUMN execution_scope text;
ALTER TABLE channel_run_completion_routes ADD COLUMN execution_scope text;
ALTER TABLE session_delivery_manifests ADD COLUMN execution_scope text;
ALTER TABLE surface_action_executions ADD COLUMN execution_scope text;
ALTER TABLE session_goals ADD COLUMN execution_scope text;
ALTER TABLE session_delegations ADD COLUMN execution_scope text;

ALTER TABLE sessions ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();
ALTER TABLE agent_runs ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();
ALTER TABLE workflow_executions ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();
ALTER TABLE automation_tasks ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();
ALTER TABLE automation_runs ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();
ALTER TABLE channel_outbound_messages ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();
ALTER TABLE channel_run_completion_routes ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();
ALTER TABLE session_delivery_manifests ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();
ALTER TABLE surface_action_executions ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();
ALTER TABLE session_goals ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();
ALTER TABLE session_delegations ALTER COLUMN execution_scope SET DEFAULT keeco_execution_scope();

CREATE INDEX agent_runs_execution_scan ON agent_runs(execution_scope,status,created_at);
CREATE INDEX workflow_executions_execution_scan ON workflow_executions(execution_scope,status,created_at);
CREATE INDEX automation_tasks_execution_scan ON automation_tasks(execution_scope,next_due_at) WHERE enabled;
CREATE INDEX automation_runs_execution_scan ON automation_runs(execution_scope,available_at);
CREATE INDEX channel_outbound_execution_scan ON channel_outbound_messages(execution_scope,state,next_attempt_at);

-- An old/unscoped consumer must not bypass the new application's claim filters.
CREATE FUNCTION keeco_guard_outbox_claim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.claimed AND NOT OLD.claimed AND NOT EXISTS (
    SELECT 1 FROM agent_runs r WHERE r.id=NEW.run_id AND keeco_owns_execution(r.execution_scope)
  ) THEN
    RAISE EXCEPTION 'execution belongs to another service' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER execution_scope_claim BEFORE UPDATE ON agent_outbox
  FOR EACH ROW EXECUTE FUNCTION keeco_guard_outbox_claim();

CREATE FUNCTION keeco_guard_session_execution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT keeco_owns_execution(NEW.execution_scope) THEN
    RAISE EXCEPTION 'execution belongs to another service' USING ERRCODE='55000';
  END IF;
  IF NEW.session_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM sessions s WHERE s.id=NEW.session_id AND keeco_owns_execution(s.execution_scope)
  ) THEN
    RAISE EXCEPTION 'session execution belongs to another service' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER execution_scope_admission BEFORE INSERT ON agent_runs
  FOR EACH ROW EXECUTE FUNCTION keeco_guard_session_execution();

-- Claim fields are protected in the database as well as in application scans.
CREATE FUNCTION keeco_guard_execution_claim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT keeco_owns_execution(NEW.execution_scope) THEN
    RAISE EXCEPTION 'execution belongs to another service' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER execution_scope_claim BEFORE UPDATE OF claimed_at,claimed_by ON workflow_executions
  FOR EACH ROW EXECUTE FUNCTION keeco_guard_execution_claim();
CREATE TRIGGER execution_scope_claim BEFORE UPDATE OF lease_until ON automation_runs
  FOR EACH ROW EXECUTE FUNCTION keeco_guard_execution_claim();
CREATE TRIGGER execution_scope_claim BEFORE UPDATE OF state ON channel_outbound_messages
  FOR EACH ROW EXECUTE FUNCTION keeco_guard_execution_claim();
CREATE TRIGGER execution_scope_claim BEFORE UPDATE OF fence_token ON channel_run_completion_routes
  FOR EACH ROW EXECUTE FUNCTION keeco_guard_execution_claim();
CREATE TRIGGER execution_scope_claim BEFORE UPDATE OF executed_at ON surface_action_executions
  FOR EACH ROW EXECUTE FUNCTION keeco_guard_execution_claim();

-- A missing sender must not resurrect work that has exhausted its budget.
-- Expired deliveries have an uncertain external outcome; never automatically resend.
UPDATE channel_outbound_messages SET state='dead',
  last_failure_code=CASE WHEN state='delivering' THEN 'delivery_outcome_unknown' ELSE 'retry_budget_exhausted' END,
  updated_at=now()
WHERE state='delivering' OR (state='pending' AND attempt_count>=max_attempts);
