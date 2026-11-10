-- An operator's observation is evidence only. Older workers continue reading
-- workflow_effect_resolutions for execution recovery and never see these rows.
CREATE TABLE workflow_effect_attestations (
  tenant_id text NOT NULL, run_id text NOT NULL REFERENCES agent_runs(id),
  call_id text NOT NULL REFERENCES agent_calls(id), generation bigint NOT NULL,
  resolution_key text NOT NULL, intent_digest text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('confirmed_applied','confirmed_not_applied')),
  request_digest text NOT NULL, provider_ref text NOT NULL,
  receipt_ref text NOT NULL, receipt_digest text NOT NULL, reason text NOT NULL,
  resolved_by text NOT NULL, created_at timestamptz NOT NULL,
  PRIMARY KEY (call_id,generation), UNIQUE (tenant_id,run_id,resolution_key)
);
