-- Historical source identities remain explicit; the new entity IDs are UUID v7.
ALTER TABLE usage_events
  ALTER COLUMN legacy_cost TYPE numeric(38,12),
  ADD COLUMN legacy_source_schema text,
  ADD COLUMN legacy_event_id text,
  ADD COLUMN legacy_model_catalog_id text,
  ADD COLUMN legacy_provider_id text;
CREATE UNIQUE INDEX usage_events_legacy_identity
  ON usage_events(legacy_source_schema,legacy_event_id)
  WHERE legacy_event_id IS NOT NULL;
