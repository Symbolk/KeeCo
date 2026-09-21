-- P09 batch 3: durable outbox for usage metering. When the ledger write
-- fails transiently the metered event is queued here and replayed by the
-- flusher with capped exponential backoff; the usage_events UNIQUE
-- (tenant_id, request_id) dedup makes replay exactly-once at the ledger.
-- `event` is the full UsageEventInput as jsonb with cost_micros serialized
-- as a decimal string (jsonb has no bigint).
CREATE TABLE usage_outbox (
  id bigserial PRIMARY KEY,
  event jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX usage_outbox_pending_idx ON usage_outbox (next_attempt_at, id);
