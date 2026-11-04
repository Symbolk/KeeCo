-- Service permission declarations belong to the original Agent domain.
-- Historical installations and publication receipts create no license rows.
CREATE TABLE agent_service_licenses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX agent_service_licenses_agent ON agent_service_licenses(tenant_id,agent_id);
CREATE TABLE agent_service_license_revocations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  license_id TEXT NOT NULL,
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  UNIQUE (tenant_id,license_id),
  FOREIGN KEY (tenant_id,license_id) REFERENCES agent_service_licenses(tenant_id,id)
);
