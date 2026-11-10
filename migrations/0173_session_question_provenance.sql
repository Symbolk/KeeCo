-- Question visibility is tied to the originating Run/input. Historic unknown
-- provenance remains NULL; joining a Session never grants unknown history.
ALTER TABLE session_questions ADD COLUMN IF NOT EXISTS source_input_seq BIGINT
  CHECK (source_input_seq IS NULL OR source_input_seq > 0);
