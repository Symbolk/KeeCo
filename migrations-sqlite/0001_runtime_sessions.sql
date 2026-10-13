CREATE TABLE runtime_sessions (
  id TEXT PRIMARY KEY, header TEXT NOT NULL, inherited INTEGER NOT NULL CHECK(inherited>=0),
  event_count INTEGER NOT NULL DEFAULT 0 CHECK(event_count>=0),
  materialized INTEGER NOT NULL DEFAULT 0, writer TEXT,
  checkpoint_seq INTEGER, checkpoint_data BLOB, checkpoint_digest TEXT
);
CREATE TABLE runtime_session_events (
  session_id TEXT NOT NULL REFERENCES runtime_sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK(seq>=0), event TEXT NOT NULL,
  PRIMARY KEY(session_id,seq)
);
