-- New upgrades bind directly to Session. Historical source rows stay intact.
ALTER TABLE skill_upgrade_requests ADD COLUMN session_id text REFERENCES sessions(id);
ALTER TABLE skill_upgrade_requests ALTER COLUMN collaboration_id DROP NOT NULL;
UPDATE skill_upgrade_requests r SET session_id=a.session_id
FROM session_aliases a WHERE a.tenant_id=r.tenant_id AND a.source_kind='collaboration'
  AND a.source_id=r.collaboration_id;
UPDATE skill_upgrade_requests SET body=(body-'collaborationId')||jsonb_build_object('sessionId',session_id);
CREATE INDEX skill_upgrade_requests_session_idx ON skill_upgrade_requests(tenant_id,session_id);
