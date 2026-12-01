-- Preserve the original messages, claims and authorization as history.
UPDATE session_inputs
SET status = 'rejected',
    blocked_reason = 'companion_policy_retired',
    updated_at = now()
WHERE kind <> 'context'
  AND status IN ('queued', 'accepted', 'attached')
  AND jsonb_typeof(authority_ceiling -> 'companionPolicy') = 'object';
