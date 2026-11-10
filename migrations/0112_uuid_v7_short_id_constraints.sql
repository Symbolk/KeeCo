-- Accept new UUID v7 entity IDs without rejecting existing short-form rows.
-- The later data cutover will rewrite old primary keys and their references.
CREATE OR REPLACE FUNCTION keeco_is_uuid_v7(value text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
$$;

ALTER TABLE app_notifications DROP CONSTRAINT IF EXISTS app_notifications_id_check;
ALTER TABLE app_notifications ADD CONSTRAINT app_notifications_id_check
  CHECK (keeco_is_uuid_v7(id) OR id ~ '^[A-Za-z0-9]{12}$');

ALTER TABLE knowledge_bases DROP CONSTRAINT IF EXISTS knowledge_bases_id_check;
ALTER TABLE knowledge_bases ADD CONSTRAINT knowledge_bases_id_check
  CHECK (keeco_is_uuid_v7(id) OR id ~ '^[A-Za-z0-9]{12}$');

ALTER TABLE memory_stores DROP CONSTRAINT IF EXISTS memory_stores_id_check;
ALTER TABLE memory_stores ADD CONSTRAINT memory_stores_id_check
  CHECK (keeco_is_uuid_v7(id) OR id ~ '^[A-Za-z0-9]{12}$');

ALTER TABLE identity_service_accounts DROP CONSTRAINT IF EXISTS identity_service_accounts_id_check;
ALTER TABLE identity_service_accounts ADD CONSTRAINT identity_service_accounts_id_check
  CHECK (keeco_is_uuid_v7(id) OR id ~ '^[A-Za-z0-9]{12}$');

ALTER TABLE global_tags DROP CONSTRAINT IF EXISTS global_tags_id_check;
ALTER TABLE global_tags ADD CONSTRAINT global_tags_id_check
  CHECK (keeco_is_uuid_v7(id) OR id ~ '^[A-Za-z0-9]{12}$');
