-- Immutable native creation provenance, owned by the existing Agent platform.
-- No backfill: historical created_by strings do not establish publication rights.
CREATE TABLE agent_creation_evidence (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  UNIQUE (tenant_id, agent_id)
);
CREATE INDEX agent_creation_evidence_owner ON agent_creation_evidence(tenant_id,user_id);
