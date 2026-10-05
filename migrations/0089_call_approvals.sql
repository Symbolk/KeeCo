-- Approval is part of the authoritative call intent, committed with its outbox.
-- Pre-policy calls remain NULL; approval never upgrades a legacy permission.
ALTER TABLE agent_calls ADD COLUMN approval jsonb;
ALTER TABLE agent_calls ADD CONSTRAINT agent_call_approval_shape CHECK (
  approval IS NULL OR (
    jsonb_typeof(approval) = 'object'
    AND approval ?& ARRAY['requestDigest', 'status', 'requestedAt', 'decidedAt', 'decidedBy']
    AND approval->>'status' IN ('pending', 'approved', 'rejected')
    AND approval->>'requestDigest' ~ '^[a-f0-9]{64}$'
  )
);
