CREATE TABLE acp_configuration_events (
  id text PRIMARY KEY,
  session_key text NOT NULL REFERENCES acp_sessions(session_key),
  connection_id text NOT NULL REFERENCES acp_connections(connection_id),
  payload jsonb NOT NULL
);
CREATE INDEX acp_configuration_session_idx ON acp_configuration_events(session_key, id);
