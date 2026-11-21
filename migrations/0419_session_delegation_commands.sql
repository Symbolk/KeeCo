CREATE TABLE session_delegation_commands (
  tenant_id text NOT NULL,
  session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  command_key text NOT NULL,
  delegation_id text NOT NULL UNIQUE,
  PRIMARY KEY (tenant_id, session_id, command_key)
);
