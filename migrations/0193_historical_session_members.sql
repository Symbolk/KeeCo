-- Preserve legacy history and existing Session revocations; migrate only missing principals.
WITH migrated AS (
  INSERT INTO session_memberships
    (id,session_id,tenant_id,principal_type,principal_id,role,history_grant,history_from_input_seq,status,policy_revision,created_at,updated_at)
  SELECT 'legacy-member:' || p.id,a.session_id,a.tenant_id,p.principal_type,p.principal_id,
    CASE p.role WHEN 'owner' THEN 'editor' WHEN 'coordinator' THEN 'editor'
      WHEN 'contributor' THEN 'editor' WHEN 'reviewer' THEN 'reviewer' ELSE 'viewer' END,
    false,s.next_input_seq,p.status,s.policy_revision+1,p.created_at,p.updated_at
  FROM collaboration_participants p
  JOIN collaborations c ON c.id=p.collaboration_id
  JOIN session_aliases a ON a.tenant_id=c.tenant_id AND a.source_kind='collaboration' AND a.source_id=c.id
  JOIN sessions s ON s.id=a.session_id AND s.tenant_id=a.tenant_id
  WHERE p.participant_scope='collaboration' AND p.principal_type IN ('human','agent')
  ON CONFLICT (session_id,principal_type,principal_id) DO NOTHING
  RETURNING session_id
)
UPDATE sessions SET policy_revision=policy_revision+1
WHERE id IN (SELECT session_id FROM migrated);
