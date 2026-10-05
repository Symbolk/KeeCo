-- Resource relation visibility follows the originating input just like its
-- message/Run. Unknown historic provenance remains NULL and is never widened
-- to current members simply because a resource link was refreshed.
ALTER TABLE session_resource_links ADD COLUMN IF NOT EXISTS source_input_seq BIGINT
  CHECK (source_input_seq IS NULL OR source_input_seq > 0);
