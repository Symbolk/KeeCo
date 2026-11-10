-- Durable deduplication for empty conversations created through management tools.
CREATE TABLE session_management_creations (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  command_key text NOT NULL,
  digest text NOT NULL,
  session_id text NOT NULL REFERENCES sessions(id),
  PRIMARY KEY (tenant_id, owner_user_id, command_key)
);
ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_title_source_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_title_source_check
  CHECK (title_source IN ('manual', 'requested', 'auto', 'delegated'));
