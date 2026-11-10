CREATE TABLE model_catalog_migration_map (
  source_schema text NOT NULL,
  source_table text NOT NULL CHECK (source_table IN ('model_providers','models','model_routes','model_grants')),
  source_id text NOT NULL,
  target_id text NOT NULL,
  PRIMARY KEY(source_schema,source_table,source_id),
  UNIQUE(source_table,target_id)
);
ALTER TABLE models ADD COLUMN parameter_policy jsonb,
  ADD COLUMN legacy_model_spec_id text;
ALTER TABLE model_routes ADD COLUMN parameter_policy jsonb;
