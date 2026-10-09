-- Reverse dependencies cover every retained version. They contain identities only.
CREATE TABLE memory_experience_dependencies (
  owner_account_id text NOT NULL,
  parent_id text NOT NULL,
  child_id text NOT NULL,
  PRIMARY KEY (owner_account_id,parent_id,child_id),
  FOREIGN KEY (owner_account_id,parent_id) REFERENCES memory_experience_heads(owner_account_id,id) ON DELETE CASCADE,
  FOREIGN KEY (owner_account_id,child_id) REFERENCES memory_experience_heads(owner_account_id,id) ON DELETE CASCADE
);
CREATE INDEX memory_experience_dependency_children ON memory_experience_dependencies(owner_account_id,child_id);
CREATE TABLE memory_experience_erasure_queue (
  owner_account_id text NOT NULL,
  parent_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_account_id,parent_id),
  FOREIGN KEY (owner_account_id,parent_id) REFERENCES memory_experience_heads(owner_account_id,id) ON DELETE CASCADE
);
CREATE INDEX memory_experience_erasure_order ON memory_experience_erasure_queue(created_at,owner_account_id,parent_id);

INSERT INTO memory_experience_dependencies(owner_account_id,parent_id,child_id)
SELECT DISTINCT v.owner_account_id,p->>'id',v.id
FROM memory_experience_versions v
JOIN memory_experience_heads child ON child.owner_account_id=v.owner_account_id AND child.id=v.id
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(v.data->'parents')='array' THEN v.data->'parents' ELSE '[]'::jsonb END) p
JOIN memory_experience_heads parent ON parent.owner_account_id=v.owner_account_id AND parent.id=p->>'id'
WHERE child.data->>'status'<>'revoked';
-- Resume erasure even if a parent was forgotten before this migration existed.
INSERT INTO memory_experience_erasure_queue(owner_account_id,parent_id)
SELECT DISTINCT d.owner_account_id,d.parent_id FROM memory_experience_dependencies d
JOIN memory_experience_heads h ON h.owner_account_id=d.owner_account_id AND h.id=d.parent_id
WHERE h.data->>'status'='revoked';
