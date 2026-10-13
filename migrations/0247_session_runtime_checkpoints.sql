-- Disposable, versioned cache. Canonical events and ownership remain authoritative.
ALTER TABLE agent_session_logs ADD COLUMN checkpoint_seq bigint;
ALTER TABLE agent_session_logs ADD COLUMN checkpoint_data bytea;
ALTER TABLE agent_session_logs ADD COLUMN checkpoint_digest text;
ALTER TABLE agent_session_logs ADD CONSTRAINT session_checkpoint_bound CHECK (
  checkpoint_data IS NULL OR (octet_length(checkpoint_data)<=16777216
    AND checkpoint_seq>=0 AND checkpoint_seq<=event_count));
