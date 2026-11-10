CREATE TABLE login_host_migration_map (
  source_schema text NOT NULL,
  source_id text NOT NULL,
  target_id text NOT NULL REFERENCES platform_login_hosts(id),
  PRIMARY KEY(source_schema,source_id)
);
CREATE TABLE oauth_login_attempts (
  id text PRIMARY KEY,
  host_id text NOT NULL REFERENCES platform_login_hosts(id),
  provider text NOT NULL,
  state_hash text NOT NULL UNIQUE,
  browser_hash text NOT NULL,
  config_digest text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_login_attempts_expiry ON oauth_login_attempts(expires_at);
