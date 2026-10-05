-- Preserve historical conversations as immutable Session facts. This does
-- not import live queues, revive Runs, approve questions or grant memberships.
-- Old sources without a trustworthy input boundary are owner-visible only.

UPDATE agent_runs r SET session_id=a.session_id
FROM collaboration_runs old JOIN session_aliases a
  ON a.tenant_id=old.tenant_id AND a.source_kind='collaboration' AND a.source_id=old.collaboration_id
WHERE r.tenant_id=old.tenant_id AND r.session_id IS NULL
  AND (r.id=old.inner_run_id OR r.id=old.continuation_run_id);

CREATE TEMP TABLE session_history_import ON COMMIT DROP AS
SELECT a.session_id,a.tenant_id,'history:input:' || i.id AS event_id,
  'history.user_message'::text AS event_type,'human'::text AS actor_type,i.user_id AS actor_id,
  jsonb_build_object('text',i.text,'historical',true,'historicalAt',i.created_at,
    'sourceInputSeq',NULL,'legacyInputRef',i.id,'attachments',i.attachments,'status',i.status) AS payload,
  i.created_at AS occurred_at
FROM assistant_inputs i JOIN session_aliases a
  ON a.tenant_id=i.tenant_id AND a.source_kind='assistant' AND a.source_id=i.session_id
WHERE i.status IN ('committed','claimed')
UNION ALL
SELECT a.session_id,a.tenant_id,'history:activity:' || activity.id,
  'history.agent_message','service','history-import',
  jsonb_build_object('text',COALESCE(r.output,activity.projected_output,NULLIF(activity.summary,''),''),
    'historical',true,'historicalAt',COALESCE(activity.ended_at,activity.created_at),'sourceInputSeq',NULL,
    'legacyActivityRef',activity.id,'runId',r.id,'status',COALESCE(r.status,activity.status)),
  COALESCE(activity.ended_at,activity.created_at)
FROM assistant_activities activity JOIN session_aliases a
  ON a.source_kind='assistant' AND a.source_id=activity.session_id
JOIN sessions s ON s.id=a.session_id AND s.tenant_id=a.tenant_id
LEFT JOIN agent_runs r ON r.id=activity.run_id AND r.tenant_id=a.tenant_id AND r.session_id=a.session_id
WHERE COALESCE(r.output,activity.projected_output,NULLIF(activity.summary,''),'')<>''
UNION ALL
SELECT a.session_id,a.tenant_id,'history:message:' || m.id,
  CASE WHEN m.author_type='human' THEN 'history.user_message'
    WHEN m.author_type='agent' THEN 'history.agent_message' ELSE 'history.notice' END,
  CASE WHEN m.author_type IN ('human','agent','service') THEN m.author_type ELSE 'service' END,
  m.author_id,jsonb_build_object('text',m.content,'historical',true,'historicalAt',m.created_at,
    'sourceInputSeq',NULL,'legacyMessageRef',m.id,'legacyThreadRef',m.thread_id,'legacyType',m.type),m.created_at
FROM collaboration_messages m JOIN session_aliases a
  ON a.source_kind='collaboration' AND a.source_id=m.collaboration_id
JOIN sessions s ON s.id=a.session_id AND s.tenant_id=a.tenant_id
WHERE m.withdrawn_at IS NULL AND m.content<>''
  -- The former single-user surface already wrote inputs and ledger activities;
  -- importing its mirrored message table too would duplicate the conversation.
  AND NOT EXISTS (SELECT 1 FROM session_aliases previous
    WHERE previous.session_id=a.session_id AND previous.tenant_id=a.tenant_id AND previous.source_kind='assistant');

DO $$
DECLARE current_session RECORD; added_count bigint;
BEGIN
  FOR current_session IN SELECT s.id,s.next_event_seq FROM sessions s
    WHERE EXISTS (SELECT 1 FROM session_history_import h WHERE h.session_id=s.id AND h.tenant_id=s.tenant_id)
    ORDER BY s.id FOR UPDATE
  LOOP
    WITH missing AS (
      SELECT h.* FROM session_history_import h WHERE h.session_id=current_session.id
        AND NOT EXISTS (SELECT 1 FROM session_events e WHERE e.session_id=h.session_id
          AND e.source_kind='session' AND e.source_event_id=h.event_id)
    ), ordered AS (
      SELECT missing.*,ROW_NUMBER() OVER (ORDER BY occurred_at,event_id)-1 AS "offset" FROM missing
    ), inserted AS (
      INSERT INTO session_events (session_id,seq,event_id,source_kind,source_id,source_event_id,
        actor_type,actor_id,type,item_id,audience,payload,occurred_at)
      SELECT session_id,current_session.next_event_seq+ordered."offset",event_id,'session',session_id,event_id,
        actor_type,actor_id,event_type,event_id,'owner',payload,occurred_at FROM ordered RETURNING 1
    ) SELECT COUNT(*) INTO added_count FROM inserted;
    UPDATE sessions SET next_event_seq=next_event_seq+added_count WHERE id=current_session.id;
  END LOOP;
END $$;
