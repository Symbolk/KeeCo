ALTER TABLE collaboration_runs ADD COLUMN approval_mode text
  CHECK (approval_mode IN ('always_ask', 'on_demand', 'full_access'));

-- Durable original interaction identities support reconnect/lost-ack replay.
CREATE INDEX collaboration_native_approval_interaction
  ON collaboration_events ((payload->>'runId'), (payload->'waiting'->>'interactionId'))
  WHERE type = 'run.waiting_approval';
