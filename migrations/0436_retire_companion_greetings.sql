-- Early automatic greetings had a service trigger instead of a policy stamp.
-- Reject undelivered greetings and fence their Runs while retaining history.
UPDATE session_inputs
SET status = 'rejected', blocked_reason = 'companion_greeting_retired', updated_at = now()
WHERE actor_type = 'service'
  AND kind <> 'context'
  AND status IN ('queued', 'accepted', 'attached')
  AND authority_ceiling ->> 'trigger' = 'companion-greeting';

UPDATE agent_runs AS r
SET session_stop_epoch = NULL
FROM session_inputs AS i
WHERE r.session_id = i.session_id
  AND r.tenant_id = i.tenant_id
  AND r.session_stop_epoch IS NOT NULL
  AND i.actor_type = 'service'
  AND i.authority_ceiling ->> 'trigger' = 'companion-greeting'
  AND i.input_seq::text = COALESCE(
    r.input #>> '{sessionContext,answeringInputSeq}',
    r.input #>> '{sessionContext,sourceInputSeq}'
  );
