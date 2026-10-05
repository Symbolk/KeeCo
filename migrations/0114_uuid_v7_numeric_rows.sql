-- Writer-stop migration: remint legacy sequence primary keys without dropping
-- any outbox/audit row. Keep a permanent reverse lookup for old receipts.
INSERT INTO keeco_legacy_numeric_id_aliases(entity_table, old_id, new_id)
SELECT 'agent_outbox', id::text, keeco_uuid_v7()::text FROM agent_outbox;
ALTER TABLE agent_outbox ALTER COLUMN id DROP DEFAULT;
ALTER TABLE agent_outbox ALTER COLUMN id TYPE text USING id::text;
UPDATE agent_outbox t SET id = a.new_id FROM keeco_legacy_numeric_id_aliases a
WHERE a.entity_table='agent_outbox' AND t.id=a.old_id;
ALTER TABLE agent_outbox ALTER COLUMN id SET DEFAULT keeco_uuid_v7()::text;

INSERT INTO keeco_legacy_numeric_id_aliases(entity_table, old_id, new_id)
SELECT 'identity_audit_log', id::text, keeco_uuid_v7()::text FROM identity_audit_log;
ALTER TABLE identity_audit_log ALTER COLUMN id DROP DEFAULT;
ALTER TABLE identity_audit_log ALTER COLUMN id TYPE text USING id::text;
UPDATE identity_audit_log t SET id = a.new_id FROM keeco_legacy_numeric_id_aliases a
WHERE a.entity_table='identity_audit_log' AND t.id=a.old_id;
ALTER TABLE identity_audit_log ALTER COLUMN id SET DEFAULT keeco_uuid_v7()::text;

INSERT INTO keeco_legacy_numeric_id_aliases(entity_table, old_id, new_id)
SELECT 'capability_conversion_audit_log', id::text, keeco_uuid_v7()::text FROM capability_conversion_audit_log;
ALTER TABLE capability_conversion_audit_log ALTER COLUMN id DROP DEFAULT;
ALTER TABLE capability_conversion_audit_log ALTER COLUMN id TYPE text USING id::text;
UPDATE capability_conversion_audit_log t SET id = a.new_id FROM keeco_legacy_numeric_id_aliases a
WHERE a.entity_table='capability_conversion_audit_log' AND t.id=a.old_id;
ALTER TABLE capability_conversion_audit_log ALTER COLUMN id SET DEFAULT keeco_uuid_v7()::text;

INSERT INTO keeco_legacy_numeric_id_aliases(entity_table, old_id, new_id)
SELECT 'branding_audit_log', id::text, keeco_uuid_v7()::text FROM branding_audit_log;
ALTER TABLE branding_audit_log ALTER COLUMN id DROP DEFAULT;
ALTER TABLE branding_audit_log ALTER COLUMN id TYPE text USING id::text;
UPDATE branding_audit_log t SET id = a.new_id FROM keeco_legacy_numeric_id_aliases a
WHERE a.entity_table='branding_audit_log' AND t.id=a.old_id;
ALTER TABLE branding_audit_log ALTER COLUMN id SET DEFAULT keeco_uuid_v7()::text;

INSERT INTO keeco_legacy_numeric_id_aliases(entity_table, old_id, new_id)
SELECT 'tags_audit_log', id::text, keeco_uuid_v7()::text FROM tags_audit_log;
ALTER TABLE tags_audit_log ALTER COLUMN id DROP DEFAULT;
ALTER TABLE tags_audit_log ALTER COLUMN id TYPE text USING id::text;
UPDATE tags_audit_log t SET id = a.new_id FROM keeco_legacy_numeric_id_aliases a
WHERE a.entity_table='tags_audit_log' AND t.id=a.old_id;
ALTER TABLE tags_audit_log ALTER COLUMN id SET DEFAULT keeco_uuid_v7()::text;
