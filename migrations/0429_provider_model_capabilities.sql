CREATE TABLE provider_model_capabilities (
  tenant_id text NOT NULL,
  provider_id text NOT NULL REFERENCES model_providers(id) ON DELETE CASCADE,
  protocol text NOT NULL,
  connection_digest text NOT NULL,
  models jsonb NOT NULL,
  PRIMARY KEY (tenant_id, provider_id, protocol)
);
