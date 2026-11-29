-- The delegation itself could carry Kee authority separately from the Run's input.
-- Cover a child whose Run committed before its delegation recorded the child ID.
UPDATE agent_runs AS r
SET session_stop_epoch = NULL
FROM session_delegations AS d
WHERE r.tenant_id = d.tenant_id AND r.session_id = d.session_id
  AND r.session_stop_epoch IS NOT NULL
  AND (
    d.child_run_id = r.id
    OR (
      d.child_run_id IS NULL
      AND d.parent_run_id = r.parent_run_id
      AND r.idempotency_key = 'delegation:' || d.id
    )
  )
  AND jsonb_typeof(d.authority_ceiling -> 'companionPolicy') = 'object';

UPDATE session_delegations
SET state = 'canceled', updated_at = now()
WHERE state IN ('pending', 'dispatched', 'waiting_question', 'awaiting_resolution')
  AND jsonb_typeof(authority_ceiling -> 'companionPolicy') = 'object';

-- Retired work no longer holds exclusive Session resources.
UPDATE session_delegation_resources AS r
SET released_at = now()
FROM session_delegations AS d
WHERE d.id = r.delegation_id AND d.tenant_id = r.tenant_id AND d.session_id = r.session_id
  AND d.state = 'canceled' AND r.released_at IS NULL
  AND jsonb_typeof(d.authority_ceiling -> 'companionPolicy') = 'object';
