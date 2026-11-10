CREATE TABLE capability_run_refusals (
  id text PRIMARY KEY CHECK(keeco_is_uuid_v7(id)), run_id text NOT NULL REFERENCES agent_runs(id),
  executor_key text NOT NULL, capability text NOT NULL, settings_revision integer NOT NULL,
  policy_revision integer NOT NULL, source_call_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(run_id,executor_key,capability)
);
