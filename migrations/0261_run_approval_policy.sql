-- Runtime permission choices are separate from the immutable submitted input.
ALTER TABLE agent_runs ADD COLUMN approval_policy jsonb;
ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_approval_policy_mode CHECK (
  approval_policy IS NULL OR (
    approval_policy ?& ARRAY['mode', 'revision', 'updatedAt', 'updatedBy']
    AND approval_policy->>'mode' IN ('always_ask', 'on_demand', 'full_access')
    AND (approval_policy->>'revision')::bigint > 0
  )
);
-- NULL denotes an explicit/plugin ask (including historical unknown origins).
ALTER TABLE agent_run_tool_approvals ADD COLUMN policy_revision bigint;
ALTER TABLE agent_run_tool_approvals ADD COLUMN policy_side_effect text
  CHECK (policy_side_effect IN ('none', 'idempotent', 'external-unknown'));
