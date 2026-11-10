CREATE TABLE capability_authorization_records (
  id text PRIMARY KEY CHECK(keeco_is_uuid_v7(id)), account_id text NOT NULL REFERENCES identity_accounts(id),
  run_id text NOT NULL REFERENCES agent_runs(id), call_id text NOT NULL, capability text NOT NULL,
  executor_key text NOT NULL, basis text NOT NULL CHECK(basis='task-full-access'), revision integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(run_id,call_id,executor_key,revision,basis)
);
CREATE INDEX capability_authorization_records_owner ON capability_authorization_records(account_id,executor_key,created_at DESC);
