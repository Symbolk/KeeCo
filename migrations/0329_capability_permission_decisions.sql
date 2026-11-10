-- A durable receipt makes a lost HTTP response safe to retry without another grant.
CREATE TABLE capability_permission_decisions (
  run_id text NOT NULL REFERENCES agent_runs(id),
  call_id text NOT NULL,
  principal_id text NOT NULL,
  request_digest text NOT NULL,
  offer_digest text NOT NULL,
  task_only boolean NOT NULL,
  authorization_id text NOT NULL,
  revision integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, call_id)
);
