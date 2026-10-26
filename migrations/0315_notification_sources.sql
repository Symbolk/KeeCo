-- Producer retry identity is distinct from the backend-issued notification UUID.
ALTER TABLE app_notifications ADD COLUMN source_key text;
CREATE UNIQUE INDEX app_notifications_source_key ON app_notifications(tenant_id,user_id,source_key);
