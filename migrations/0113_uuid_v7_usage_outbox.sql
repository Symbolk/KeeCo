-- Outbox row IDs are KeeCo entities. Keep an old-to-new lookup while
-- retaining every queued event and its request-id deduplication key.
CREATE TABLE keeco_legacy_numeric_id_aliases (
  entity_table text NOT NULL,
  old_id text NOT NULL,
  new_id text NOT NULL CHECK (keeco_is_uuid_v7(new_id)),
  PRIMARY KEY (entity_table, old_id),
  UNIQUE (entity_table, new_id)
);
INSERT INTO keeco_legacy_numeric_id_aliases(entity_table, old_id, new_id)
SELECT 'usage_outbox', id::text, keeco_uuid_v7()::text FROM usage_outbox;
ALTER TABLE usage_outbox ALTER COLUMN id DROP DEFAULT;
ALTER TABLE usage_outbox ALTER COLUMN id TYPE text USING id::text;
UPDATE usage_outbox t SET id = a.new_id FROM keeco_legacy_numeric_id_aliases a
WHERE a.entity_table='usage_outbox' AND t.id=a.old_id;
ALTER TABLE usage_outbox ALTER COLUMN id SET DEFAULT keeco_uuid_v7()::text;
