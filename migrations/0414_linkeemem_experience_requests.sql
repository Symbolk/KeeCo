-- keeco-independent-migration
-- Only request and payload digests stay on the host. Experience content lives in the authorized library.
CREATE TABLE linkeemem_experience_requests (
  request_key TEXT PRIMARY KEY,
  content_digest TEXT NOT NULL,
  experience_id TEXT NOT NULL UNIQUE
);
