-- A migration receipt refers to the original authoritative goal UUID; it is not a second goal.
CREATE TABLE companion_goal_migrations (
  goal_id text PRIMARY KEY CHECK (keeco_is_uuid_v7(goal_id)),
  account_id text NOT NULL REFERENCES identity_accounts(id),
  device_id text NOT NULL REFERENCES identity_login_devices(id),
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  user_id text NOT NULL REFERENCES identity_users(id),
  session_id text NOT NULL REFERENCES sessions(id),
  digest text NOT NULL,
  manifest jsonb NOT NULL,
  settings_revision integer NOT NULL,
  model_id text NOT NULL,
  context_token text,
  state text NOT NULL CHECK (state IN ('prepared','active')) DEFAULT 'prepared',
  prepared_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz
);

-- A configured logical worker authority is not an entity or a credential.
CREATE TABLE companion_worker_presence (
  authority text PRIMARY KEY,
  seen_at timestamptz NOT NULL
);
