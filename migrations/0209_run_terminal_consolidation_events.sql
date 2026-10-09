-- Runtime-owned terminal facts. No prompt, result, model output or account policy is copied.
CREATE TABLE agent_run_terminal_events (
  id bigserial PRIMARY KEY,
  run_id text NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  status text NOT NULL CHECK(status IN ('succeeded','failed','canceled')),
  generation bigint NOT NULL,
  driver_version bigint NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX agent_run_terminal_events_run ON agent_run_terminal_events(run_id,id);
CREATE FUNCTION keeco_record_terminal_run() RETURNS trigger AS $$
BEGIN
  IF NEW.status IN ('succeeded','failed','canceled') AND
     (NEW.execution_kind IS NULL OR NEW.execution_kind IN ('legacy','harness')) THEN
    IF TG_OP='INSERT' THEN
      INSERT INTO agent_run_terminal_events(run_id,tenant_id,workspace_id,status,generation,driver_version)
      VALUES(NEW.id,NEW.tenant_id,NEW.workspace_id,NEW.status,NEW.lease_generation,NEW.driver_version);
    ELSIF OLD.status IS DISTINCT FROM NEW.status OR OLD.lease_generation IS DISTINCT FROM NEW.lease_generation OR OLD.driver_version IS DISTINCT FROM NEW.driver_version THEN
      INSERT INTO agent_run_terminal_events(run_id,tenant_id,workspace_id,status,generation,driver_version)
      VALUES(NEW.id,NEW.tenant_id,NEW.workspace_id,NEW.status,NEW.lease_generation,NEW.driver_version);
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER agent_run_terminal_fact AFTER INSERT OR UPDATE OF status,lease_generation,driver_version
  ON agent_runs FOR EACH ROW EXECUTE FUNCTION keeco_record_terminal_run();

-- No high-water cursor: a smaller sequence may commit after a larger one.
CREATE TABLE memory_consolidation_event_receipts (
  event_id bigint PRIMARY KEY REFERENCES agent_run_terminal_events(id) ON DELETE CASCADE,
  owner_account_id text REFERENCES identity_accounts(id) ON DELETE CASCADE,
  policy_version text,
  outcome text NOT NULL CHECK(outcome IN ('queued','skipped')),
  reason text NOT NULL CHECK(reason IN ('enqueued','source-unavailable','policy-unavailable','event-superseded')),
  job_id text REFERENCES memory_consolidations(id) ON DELETE SET NULL,
  processed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX memory_consolidation_event_receipts_owner ON memory_consolidation_event_receipts(owner_account_id,event_id);

-- Database clock for event eligibility. No historical tasks are automatically backfilled.
ALTER TABLE memory_consolidation_policies ADD COLUMN effective_at timestamptz NOT NULL DEFAULT clock_timestamp();
