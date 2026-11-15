-- Append-only attribution: historical request identities and monetary receipts are unchanged.
ALTER TABLE usage_events ADD COLUMN logical_request_id text;
ALTER TABLE usage_events ADD COLUMN attempt_index integer CHECK (attempt_index BETWEEN 1 AND 8);
ALTER TABLE usage_events ADD COLUMN unit_usage jsonb;
ALTER TABLE usage_events ADD CONSTRAINT usage_attempt_identity CHECK (
  (logical_request_id IS NULL AND attempt_index IS NULL) OR
  (logical_request_id IS NOT NULL AND attempt_index IS NOT NULL)
);
CREATE INDEX usage_events_logical_request ON usage_events(tenant_id,logical_request_id,attempt_index)
  WHERE logical_request_id IS NOT NULL;
