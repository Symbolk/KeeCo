-- One read policy for input admission, queue claiming and Run insertion.
-- Waiting is a durable question, never an indefinitely held model/tool call.
CREATE OR REPLACE FUNCTION session_has_blocking_question(p_session_id text, p_tenant_id text)
RETURNS boolean LANGUAGE sql STABLE STRICT AS $$
  SELECT EXISTS (
    SELECT 1 FROM session_questions q
    JOIN sessions s ON s.id=q.session_id AND s.tenant_id=q.tenant_id
    JOIN agent_runs r ON r.id=q.asked_by_run AND r.session_id=s.id AND r.tenant_id=s.tenant_id
    JOIN session_memberships m ON m.session_id=s.id AND m.tenant_id=s.tenant_id
      AND m.principal_id=r.input->'principal'->'subject'->>'id'
      AND m.principal_type=CASE WHEN r.input->'principal'->'subject'->>'kind'='user' THEN 'human' ELSE 'service' END
    WHERE s.id=p_session_id AND s.tenant_id=p_tenant_id
      AND q.status='asked' AND q.blocking='run'
      AND r.run_role IN ('root','continuation') AND r.parent_run_id IS NULL
      AND r.status IN ('pending','running','succeeded')
      AND r.session_stop_epoch=s.stop_epoch
      AND m.status='active' AND m.role IN ('owner','editor')
      AND (m.history_grant OR COALESCE(m.history_from_input_seq,s.next_input_seq)<=q.source_input_seq)
  );
$$;
