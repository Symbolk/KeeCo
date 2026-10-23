CREATE TABLE agent_catalog_localization_backup AS
SELECT 'agents'::text AS source_table, id, jsonb_build_object('name',name) AS original FROM agents
UNION ALL SELECT 'workflows', id, jsonb_build_object('name',name,'description',description) FROM workflows;
ALTER TABLE agents DROP CONSTRAINT agents_name_check;
ALTER TABLE workflows DROP CONSTRAINT workflows_name_check;
ALTER TABLE agents ALTER COLUMN name TYPE jsonb USING jsonb_build_object('zh', name);
ALTER TABLE workflows ALTER COLUMN name TYPE jsonb USING jsonb_build_object('zh', name);
ALTER TABLE workflows ALTER COLUMN description DROP DEFAULT;
ALTER TABLE workflows ALTER COLUMN description TYPE jsonb USING jsonb_build_object('zh', description);
ALTER TABLE workflows ALTER COLUMN description SET DEFAULT '{}'::jsonb;
-- Mutable draft upgrades run under the owning store lock and recompute their canonical digest.
CREATE TABLE asset_authoring_localization_backup (
  kind text NOT NULL,
  id text NOT NULL,
  original jsonb NOT NULL,
  PRIMARY KEY(kind,id)
);

ALTER TABLE agents ADD CONSTRAINT agents_name_locales CHECK (jsonb_typeof(name)='object' AND name - ARRAY['zh','en'] = '{}'::jsonb);
ALTER TABLE workflows ADD CONSTRAINT workflows_name_locales CHECK (jsonb_typeof(name)='object' AND name - ARRAY['zh','en'] = '{}'::jsonb);
