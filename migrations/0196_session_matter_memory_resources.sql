-- Session owns live matter bindings and memory; legacy rows remain migration evidence.
CREATE TABLE session_matter_bindings (LIKE collaboration_matter_bindings INCLUDING ALL);
INSERT INTO session_matter_bindings
SELECT b.id,b.tenant_id,a.session_id,b.matter_id,b.state,b.created_by_type,b.created_by_id,b.created_at,
  b.removed_by_type,b.removed_by_id,b.removed_at,b.row_version
FROM collaboration_matter_bindings b
JOIN session_aliases a ON a.tenant_id=b.tenant_id AND a.source_kind='collaboration' AND a.source_id=b.collaboration_id
ON CONFLICT DO NOTHING;
ALTER TABLE session_matter_bindings ADD CONSTRAINT session_matter_bindings_session_fk
  FOREIGN KEY (collaboration_id,tenant_id) REFERENCES sessions(id,tenant_id);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON session_matter_bindings
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();

ALTER TABLE sessions ADD COLUMN memory jsonb NOT NULL DEFAULT '{"text":"","revision":1}'::jsonb;
UPDATE sessions s SET memory=historical.memory
FROM (SELECT DISTINCT ON (a.session_id,a.tenant_id) a.session_id,a.tenant_id,c.memory
  FROM collaborations c JOIN session_aliases a
    ON a.tenant_id=c.tenant_id AND a.source_kind='collaboration' AND a.source_id=c.id
  ORDER BY a.session_id,a.tenant_id,c.updated_at DESC,c.id DESC) historical
WHERE s.id=historical.session_id AND s.tenant_id=historical.tenant_id;

INSERT INTO session_resource_links
  (id,session_id,tenant_id,relation,resource_id,version_ref,source_ref,audience,linked_at)
SELECT 'legacy-resource:'||r.collaboration_id||':'||r.id,a.session_id,r.tenant_id,
  CASE r.kind WHEN 'material' THEN 'working_set' ELSE 'artifact_delivery' END,
  r.source_kind||':'||r.source_id,'v'||COALESCE(r.snapshot->'source'->>'version','1'),
  'legacy-resource:'||r.collaboration_id||':'||r.id,'members',r.updated_at
FROM collaboration_resources r JOIN session_aliases a
  ON a.tenant_id=r.tenant_id AND a.source_kind='collaboration' AND a.source_id=r.collaboration_id
ON CONFLICT DO NOTHING;
