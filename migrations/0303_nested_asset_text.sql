-- Back up mutable text fields before replacing them. Signed documents stay byte-identical.
CREATE TABLE asset_localization_migration_backup AS
SELECT 'skills'::text AS source_table, id,
       jsonb_build_object('name', name, 'description', description, 'localization', localization) AS original
FROM skills
UNION ALL SELECT 'models'::text, id,
       jsonb_build_object('displayName', display_name, 'localization', localization)
FROM models;

-- Legacy text uses the former default locale. Explicit translations take precedence.
CREATE FUNCTION keeco_migrate_asset_text(value jsonb, field text, fallback text) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_strip_nulls(
    CASE WHEN fallback IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('zh', fallback) END
    || CASE WHEN jsonb_typeof(value -> field) = 'string' THEN jsonb_build_object('zh', value -> field) ELSE '{}'::jsonb END
    || CASE WHEN value -> 'originalText' ? field THEN jsonb_build_object('zh', value -> 'originalText' -> field) ELSE '{}'::jsonb END
    || CASE WHEN value ? (field || 'Zh') THEN jsonb_build_object('zh', value -> (field || 'Zh')) ELSE '{}'::jsonb END
    || CASE WHEN value ? (field || 'En') THEN jsonb_build_object('en', value -> (field || 'En')) ELSE '{}'::jsonb END
    || CASE WHEN jsonb_typeof(value -> field) = 'object' THEN value -> field ELSE '{}'::jsonb END
  )
$$;
ALTER TABLE skills ALTER COLUMN name DROP DEFAULT;
ALTER TABLE skills ALTER COLUMN description DROP DEFAULT;
ALTER TABLE skills ALTER COLUMN name TYPE jsonb USING keeco_migrate_asset_text(localization, 'name', name);
ALTER TABLE skills ALTER COLUMN description TYPE jsonb USING keeco_migrate_asset_text(localization, 'description', description);
ALTER TABLE skills ALTER COLUMN description SET DEFAULT '{}'::jsonb;
ALTER TABLE skills DROP COLUMN localization;
ALTER TABLE models RENAME COLUMN display_name TO name;
ALTER TABLE models ALTER COLUMN name TYPE jsonb USING keeco_migrate_asset_text(localization, 'name', name);
ALTER TABLE models ADD COLUMN description jsonb NOT NULL DEFAULT '{}'::jsonb;
UPDATE models SET description = keeco_migrate_asset_text(localization, 'description', NULL);
ALTER TABLE models DROP COLUMN localization;
DROP FUNCTION keeco_migrate_asset_text(jsonb, text, text);
ALTER TABLE skills ADD CONSTRAINT skills_name_locales CHECK (jsonb_typeof(name)='object' AND name - ARRAY['zh','en'] = '{}'::jsonb);
ALTER TABLE skills ADD CONSTRAINT skills_description_locales CHECK (jsonb_typeof(description)='object' AND description - ARRAY['zh','en'] = '{}'::jsonb);
ALTER TABLE models ADD CONSTRAINT models_name_locales CHECK (jsonb_typeof(name)='object' AND name - ARRAY['zh','en'] = '{}'::jsonb);
ALTER TABLE models ADD CONSTRAINT models_description_locales CHECK (jsonb_typeof(description)='object' AND description - ARRAY['zh','en'] = '{}'::jsonb);

-- Historical release notes preserve their original string; newly published notes use locale objects.
ALTER TABLE agent_releases ALTER COLUMN release_notes DROP DEFAULT;
ALTER TABLE agent_releases ALTER COLUMN release_notes TYPE jsonb USING to_jsonb(release_notes);
ALTER TABLE agent_releases ALTER COLUMN release_notes SET DEFAULT '{}'::jsonb;
ALTER TABLE workflow_production_releases ALTER COLUMN release_notes DROP DEFAULT;
ALTER TABLE workflow_production_releases ALTER COLUMN release_notes TYPE jsonb USING to_jsonb(release_notes);
ALTER TABLE workflow_production_releases ALTER COLUMN release_notes SET DEFAULT '{}'::jsonb;
