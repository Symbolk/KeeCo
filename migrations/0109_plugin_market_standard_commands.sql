-- Market wire idempotency for standard-package activation. The standard platform remains
-- the installation/resource authority; this table only fences HTTP command replay.
CREATE TABLE plugin_market_standard_commands (
  tenant_id text NOT NULL,
  action text NOT NULL CHECK (action = 'activate'),
  idempotency_key text NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^sha256:[0-9a-f]{64}$'),
  installation_id text NOT NULL,
  expected_control_version bigint NOT NULL CHECK (expected_control_version > 0),
  state text NOT NULL CHECK (state IN ('claimed', 'succeeded', 'failed')),
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, action, idempotency_key),
  FOREIGN KEY (installation_id, tenant_id) REFERENCES plugin_installations(id, tenant_id),
  CHECK ((state = 'succeeded') = (response IS NOT NULL))
);

CREATE INDEX plugin_market_standard_commands_installation
  ON plugin_market_standard_commands (tenant_id, installation_id, created_at DESC);
