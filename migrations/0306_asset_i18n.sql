-- Standard fields are scalar JSON strings; i18n is their only translation owner.
-- Preserve real user records before the migration. Published versions are not rewritten.
CREATE TABLE asset_i18n_migration_backup (
  source_table text NOT NULL, entity_id text NOT NULL, original jsonb NOT NULL,
  PRIMARY KEY(source_table, entity_id)
);
CREATE FUNCTION keeco_merge_asset_i18n(base jsonb, patch jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'defaultLocale', COALESCE(patch->>'defaultLocale',base->>'defaultLocale','zh-CN'),
    'translations', COALESCE((
      SELECT jsonb_object_agg(locale, COALESCE(base->'translations'->locale,'{}'::jsonb)
        || COALESCE(patch->'translations'->locale,'{}'::jsonb))
      FROM (SELECT jsonb_object_keys(COALESCE(base->'translations','{}'::jsonb)) AS locale
        UNION SELECT jsonb_object_keys(COALESCE(patch->'translations','{}'::jsonb))) locales
    ),'{}'::jsonb))
$$;
CREATE FUNCTION keeco_asset_scalar(value jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(value)='string' THEN value ELSE to_jsonb(COALESCE(
    NULLIF(value->>'zh',''), NULLIF(value->>'en',''), '')) END
$$;
CREATE FUNCTION keeco_asset_translations(value jsonb, fields text[]) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE result jsonb := '{"defaultLocale":"zh-CN","translations":{}}'; field text; locale text; old_key text;
BEGIN
  FOREACH field IN ARRAY fields LOOP
    FOREACH old_key IN ARRAY ARRAY['zh','en'] LOOP
      locale := CASE WHEN old_key='zh' THEN 'zh-CN' ELSE 'en' END;
      IF jsonb_typeof(value->field->old_key)='string' THEN
        result := keeco_merge_asset_i18n(result, jsonb_build_object('translations',
          jsonb_build_object(locale,jsonb_build_object(field,value->field->old_key))));
      END IF;
    END LOOP;
  END LOOP;
  RETURN result;
END $$;
DO $$
DECLARE table_name text; fields text[]; field text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['skills','models','agents','workflows','global_tags'] LOOP
    fields := CASE table_name WHEN 'agents' THEN ARRAY['name'] WHEN 'global_tags' THEN ARRAY['label','description'] ELSE ARRAY['name','description'] END;
    EXECUTE format('INSERT INTO asset_i18n_migration_backup SELECT %L,id,to_jsonb(t) FROM %I t',table_name,table_name);
    EXECUTE format('ALTER TABLE %I ADD COLUMN i18n jsonb NOT NULL DEFAULT ''{"defaultLocale":"zh-CN","translations":{}}''::jsonb',table_name);
    EXECUTE format('UPDATE %I t SET i18n=keeco_asset_translations(to_jsonb(t),$1)',table_name) USING fields;
    FOREACH field IN ARRAY fields LOOP
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I',table_name,table_name||'_'||field||'_locales');
      EXECUTE format('UPDATE %I SET %I=keeco_asset_scalar(%I)',table_name,field,field);
      EXECUTE format('ALTER TABLE %I ALTER COLUMN %I SET DEFAULT ''""''::jsonb',table_name,field);
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (jsonb_typeof(%I)=''string'')',table_name,table_name||'_'||field||'_scalar',field);
    END LOOP;
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (jsonb_typeof(i18n)=''object'' AND jsonb_typeof(i18n->''defaultLocale'')=''string'' AND jsonb_typeof(i18n->''translations'')=''object'')',table_name,table_name||'_i18n_object');
  END LOOP;
END $$;
DROP FUNCTION keeco_asset_translations(jsonb,text[]);
DROP FUNCTION keeco_asset_scalar(jsonb);

-- Existing release digests retain their original payloads; new releases own i18n.
ALTER TABLE agent_releases ADD COLUMN i18n jsonb;
ALTER TABLE workflow_production_releases ADD COLUMN i18n jsonb;

CREATE TABLE asset_authoring_i18n_backup (LIKE asset_authoring_localization_backup INCLUDING ALL);
