-- P09 usage metering: one durable, deduplicated event per model request.
-- The ledger is the billing authority — a redelivered request (retry, replay,
-- duplicate outbox) must never bill twice, and a failed/cancelled call with
-- real token consumption must never bill zero. Costs are integer micro-units
-- of the pricing currency (1 unit = 1e-6), computed with exact bigint
-- arithmetic off the model's pricing jsonb; NULL cost = no pricing on record
-- (still metered, never dropped).
CREATE TABLE usage_events (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  -- Caller-supplied idempotency identity for the model request (run/call).
  request_id text NOT NULL,
  subject_user_id text,
  model_catalog_id text,
  model_id text NOT NULL,
  route_id text,
  provider_id text,
  protocol text NOT NULL,
  -- succeeded | failed | cancelled | truncated | refused
  status text NOT NULL,
  error_code text,
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  total_tokens integer NOT NULL DEFAULT 0,
  cost_micros bigint,
  currency text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Dedup: one request_id per tenant bills once, whatever the redelivery path.
CREATE UNIQUE INDEX usage_events_request_idx ON usage_events (tenant_id, request_id);
CREATE INDEX usage_events_tenant_time_idx ON usage_events (tenant_id, created_at, id);
CREATE INDEX usage_events_tenant_model_idx ON usage_events (tenant_id, model_id, created_at);
