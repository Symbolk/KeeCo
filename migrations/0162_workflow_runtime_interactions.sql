-- Subordinate interaction facts. Run/call/checkpoint remain the execution authority.
CREATE TABLE workflow_runtime_waits (
  id text PRIMARY KEY, tenant_id text NOT NULL, run_id text NOT NULL REFERENCES agent_runs(id),
  request_key text NOT NULL, node_id text NOT NULL, node_kind text NOT NULL, path_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('timer','event','approval')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','signalled','timed_out','cancelled','rejected')),
  not_before timestamptz NOT NULL, deadline timestamptz NOT NULL,
  configuration jsonb NOT NULL, input jsonb NOT NULL, payload jsonb,
  signal_key text, signal_digest text, decisions jsonb NOT NULL DEFAULT '[]'::jsonb,
  decided_by text, version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(run_id,request_key)
);
CREATE INDEX workflow_runtime_waits_pending ON workflow_runtime_waits(tenant_id,run_id) WHERE status = 'pending';
CREATE TABLE workflow_effect_resolutions (
  tenant_id text NOT NULL, run_id text NOT NULL REFERENCES agent_runs(id), call_id text NOT NULL REFERENCES agent_calls(id),
  generation bigint NOT NULL, resolution_key text NOT NULL, intent_digest text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('confirmed_applied','confirmed_not_applied')),
  request_digest text NOT NULL, provider_ref text NOT NULL, receipt_ref text NOT NULL, receipt_digest text NOT NULL,
  result jsonb, reason text NOT NULL, resolved_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(call_id,generation), UNIQUE(tenant_id,run_id,resolution_key)
);
