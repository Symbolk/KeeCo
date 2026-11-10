-- Forward migration 0042: non-model usage events ledger + pending outbox.
-- Promoted verbatim by root (round 21, 2026-09-20 00:55) from
-- docs/verification/nonmodel-usage-schema.sql; depends on 0009/0011 (shared usage authority).

-- Candidate forward migration. Root supplies configured database.schema/search_path.
-- A non-model fact and its recoverable pending state share one identity authority.
-- Existing usage_events / usage_outbox / model cost and token queries stay unchanged.
CREATE TABLE usage_nonmodel_events (
  tenant_id text NOT NULL,
  id text NOT NULL,
  service text NOT NULL,
  request_id text NOT NULL,
  occurred_at timestamptz NOT NULL,
  event jsonb NOT NULL CHECK (jsonb_typeof(event)='object' AND event->>'kind'='nonmodel' AND event->>'tenantId'=tenant_id AND event->>'id'=id AND event->>'service'=service AND event->>'requestId'=request_id),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  recorded_at timestamptz,
  created_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
  last_error text,
  next_attempt_at timestamptz NOT NULL,
  lease_token text,
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,service,request_id)
);
CREATE INDEX usage_nonmodel_query ON usage_nonmodel_events(tenant_id,occurred_at,id) WHERE recorded_at IS NOT NULL;
CREATE INDEX usage_nonmodel_due ON usage_nonmodel_events(next_attempt_at,tenant_id,id) WHERE recorded_at IS NULL;
-- No model ID, fake tokens, price/currency, or auto-generated tenant/user rows.
-- Historical usage facts deliberately survive identity deletion, matching model ledger semantics.
ALTER TABLE usage_nonmodel_events ADD CONSTRAINT usage_nonmodel_fact_shape CHECK (
  event ?& ARRAY['kind','id','tenantId','requestId','subject','service','action','status','errorCode','requestCount','receivedBytes','sentBytes','occurredAt']
  AND octet_length(event::text)<=16384
  AND jsonb_typeof(event->'subject')='object'
  AND event->'subject'->>'kind' IN ('user','service')
  AND length(event->'subject'->>'id') BETWEEN 1 AND 256
  AND event->>'status' IN ('succeeded','failed','cancelled','truncated','refused')
  AND jsonb_typeof(event->'requestCount')='number'
  AND (event->>'requestCount')::numeric BETWEEN 0 AND 9007199254740991
  AND trunc((event->>'requestCount')::numeric)=(event->>'requestCount')::numeric
  AND jsonb_typeof(event->'receivedBytes')='number'
  AND (event->>'receivedBytes')::numeric BETWEEN 0 AND 9007199254740991
  AND trunc((event->>'receivedBytes')::numeric)=(event->>'receivedBytes')::numeric
  AND (event->'sentBytes'='null'::jsonb OR (jsonb_typeof(event->'sentBytes')='number'
    AND (event->>'sentBytes')::numeric BETWEEN 0 AND 9007199254740991
    AND trunc((event->>'sentBytes')::numeric)=(event->>'sentBytes')::numeric))
);
