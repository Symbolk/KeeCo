-- Revoke the Session execution fence on bindings admitted by the retired policy.
-- Keep the Run and its receipts readable, including for completed Runs whose
-- bindings could otherwise be reused for retry or continuation.
UPDATE agent_runs AS r
SET session_stop_epoch = NULL
FROM session_inputs AS i
WHERE r.session_id = i.session_id
  AND r.tenant_id = i.tenant_id
  AND r.session_stop_epoch IS NOT NULL
  AND jsonb_typeof(i.authority_ceiling -> 'companionPolicy') = 'object'
  AND i.input_seq::text = COALESCE(
    r.input #>> '{sessionContext,answeringInputSeq}',
    r.input #>> '{sessionContext,sourceInputSeq}'
  );
