-- Exact enterprise policy observations used by the original setting writer.
-- NULL is historical/incomplete; [] means no enterprise policy was required.
ALTER TABLE account_capability_setting_events
  ADD COLUMN policy_basis jsonb CHECK (policy_basis IS NULL OR jsonb_typeof(policy_basis) = 'array');
