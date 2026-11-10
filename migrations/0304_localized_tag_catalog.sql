-- Preserve the original catalog and all previously inferred references for recovery.
CREATE TABLE tag_localization_migration_backup AS SELECT * FROM global_tags;
CREATE TABLE asset_tag_links (
  asset_kind text NOT NULL CHECK (asset_kind IN ('model', 'agent', 'skill', 'workflow', 'plugin')),
  asset_id text NOT NULL,
  tag_id text NOT NULL REFERENCES global_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (asset_kind, asset_id, tag_id)
);
CREATE INDEX asset_tag_links_tag ON asset_tag_links(tag_id);
INSERT INTO asset_tag_links(asset_kind, asset_id, tag_id)
SELECT DISTINCT 'model', m.id, t.id FROM models m JOIN global_tags t
ON t.label = ANY(m.model_types) OR t.label = ANY(m.model_features);
CREATE TABLE tag_localization_unresolved AS
SELECT DISTINCT 'model'::text AS asset_kind, m.id AS asset_id, v.label AS original_label
FROM models m CROSS JOIN LATERAL unnest(m.model_types || m.model_features) AS v(label)
WHERE NOT EXISTS (SELECT 1 FROM global_tags t WHERE t.label = v.label);
-- Feature/type arrays are protocol codes, not translated labels, and remain unchanged.
DO $$ BEGIN
  IF to_regclass('agent_catalog') IS NOT NULL THEN
    EXECUTE 'INSERT INTO asset_tag_links SELECT DISTINCT ''agent'', a.id, t.id FROM agent_catalog a JOIN global_tags t ON t.label = ANY(a.tags) ON CONFLICT DO NOTHING';
    EXECUTE 'INSERT INTO tag_localization_unresolved SELECT DISTINCT ''agent'', a.id, v.label FROM agent_catalog a CROSS JOIN LATERAL unnest(a.tags) AS v(label) WHERE NOT EXISTS (SELECT 1 FROM global_tags t WHERE t.label=v.label)';
  END IF;
END $$;
ALTER TABLE global_tags DROP COLUMN label_key;
ALTER TABLE global_tags DROP CONSTRAINT global_tags_label_check;
ALTER TABLE global_tags DROP CONSTRAINT global_tags_description_check;
ALTER TABLE global_tags ALTER COLUMN label TYPE jsonb USING jsonb_build_object('zh', label);
ALTER TABLE global_tags ALTER COLUMN description DROP DEFAULT;
ALTER TABLE global_tags ALTER COLUMN description TYPE jsonb USING jsonb_build_object('zh', description);
ALTER TABLE global_tags ALTER COLUMN description SET DEFAULT '{}'::jsonb;
ALTER TABLE global_tags ADD CONSTRAINT global_tags_label_locales CHECK (jsonb_typeof(label)='object' AND label - ARRAY['zh','en'] = '{}'::jsonb);
ALTER TABLE global_tags ADD CONSTRAINT global_tags_description_locales CHECK (jsonb_typeof(description)='object' AND description - ARRAY['zh','en'] = '{}'::jsonb);
