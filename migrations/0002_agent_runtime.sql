-- S1 agent runtime: authoritative ledger for runs, tasks, calls, attempts,
-- checkpoints, per-run business events and the transactional dispatch outbox.
-- PostgreSQL is the authority; Gateway memory and Cordis events are never the
-- source of truth for these records.
CREATE TABLE agent_runs (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  authority text NOT NULL,
  idempotency_key text NOT NULL,
  idempotency_digest text NOT NULL,
  status text NOT NULL,
  input jsonb NOT NULL,
  output text,
  failure jsonb,
  budget jsonb NOT NULL,
  usage jsonb NOT NULL,
  lease_generation bigint NOT NULL,
  barrier jsonb NOT NULL,
  driver_state jsonb NOT NULL,
  driver_version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT agent_runs_idempotency UNIQUE (tenant_id, workspace_id, idempotency_key)
);
CREATE INDEX agent_runs_scope_status_idx ON agent_runs (tenant_id, workspace_id, status);
CREATE INDEX agent_runs_created_idx ON agent_runs (tenant_id, workspace_id, created_at);

CREATE TABLE agent_tasks (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES agent_runs (id),
  status text NOT NULL,
  checkpoint_id text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX agent_tasks_run_idx ON agent_tasks (run_id);

CREATE TABLE agent_calls (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES agent_runs (id),
  task_id text NOT NULL,
  kind text NOT NULL,
  status text NOT NULL,
  capability_id text NOT NULL,
  capability_version text NOT NULL,
  input jsonb NOT NULL,
  idempotency_key text NOT NULL,
  generation bigint NOT NULL,
  attempt_count int NOT NULL DEFAULT 0,
  side_effect text NOT NULL,
  deadline_at timestamptz,
  result jsonb,
  error jsonb,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT agent_calls_run_idempotency UNIQUE (run_id, idempotency_key)
);
CREATE INDEX agent_calls_run_idx ON agent_calls (run_id, status);

CREATE TABLE agent_attempts (
  id text PRIMARY KEY,
  call_id text NOT NULL REFERENCES agent_calls (id),
  run_id text NOT NULL,
  generation bigint NOT NULL,
  target_id text NOT NULL,
  status text NOT NULL,
  lease_expires_at timestamptz NOT NULL,
  dispatched_at timestamptz NOT NULL,
  settled_at timestamptz,
  receipt jsonb
);
CREATE INDEX agent_attempts_lease_idx ON agent_attempts (status, lease_expires_at);
CREATE INDEX agent_attempts_run_idx ON agent_attempts (run_id, status);
CREATE INDEX agent_attempts_call_idx ON agent_attempts (call_id);

CREATE TABLE agent_checkpoints (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES agent_runs (id),
  generation bigint NOT NULL,
  state jsonb NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX agent_checkpoints_run_idx ON agent_checkpoints (run_id, created_at);

CREATE TABLE agent_run_events (
  run_id text NOT NULL REFERENCES agent_runs (id),
  event_seq bigint NOT NULL,
  event_id text NOT NULL,
  type text NOT NULL,
  occurred_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (run_id, event_seq)
);

CREATE TABLE agent_outbox (
  id bigserial PRIMARY KEY,
  run_id text NOT NULL,
  call_id text NOT NULL,
  generation bigint NOT NULL,
  claimed boolean NOT NULL DEFAULT false,
  claimed_by text,
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_outbox_pending_idx ON agent_outbox (claimed, id);
CREATE INDEX agent_outbox_run_idx ON agent_outbox (run_id);

-- Controlled ecosystem import records: metadata and compatibility reports only.
-- An importable record never implies executable; untrusted code has no path
-- into the API process.
CREATE TABLE agent_import_records (
  id text PRIMARY KEY,
  source text NOT NULL,
  name text NOT NULL,
  version text NOT NULL,
  manifest_digest text NOT NULL,
  status text NOT NULL,
  report jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT agent_import_records_identity UNIQUE (source, name, version)
);
