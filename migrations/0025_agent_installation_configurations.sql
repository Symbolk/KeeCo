-- P12c batch 6 (b-4e): mutable desired configuration for one Agent
-- installation/environment (legacy 0206, platform style with RESTRICT foreign
-- key). Runtime and deployment revisions remain immutable compiled snapshots;
-- this row is the CAS-controlled desired state. Legacy keyed the foreign key
-- at agent_grants(tenant_id, id); this platform owns no separate grants table,
-- so the reference lands on agent_installations(id) directly.
CREATE TABLE agent_installation_configurations (
  tenant_id text NOT NULL,
  installation_id text NOT NULL REFERENCES agent_installations (id) ON DELETE RESTRICT,
  environment_id text NOT NULL CHECK (length(environment_id) BETWEEN 1 AND 256),
  generation bigint NOT NULL CHECK (generation > 0),
  spec_digest text NOT NULL,
  configuration jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, installation_id, environment_id),
  CHECK (spec_digest ~ '^sha256:[0-9a-f]{64}$' AND spec_digest !~ '^sha256:0{64}$'),
  CHECK (jsonb_typeof(configuration) = 'array'),
  CHECK (octet_length(configuration::text) BETWEEN 2 AND 1048576)
);

CREATE INDEX agent_installation_configurations_updated
  ON agent_installation_configurations (tenant_id, updated_at DESC, installation_id);

COMMENT ON TABLE agent_installation_configurations IS
  'Mutable CAS-controlled desired configuration for one (installation, environment); generation must strictly increase per upsert.';
