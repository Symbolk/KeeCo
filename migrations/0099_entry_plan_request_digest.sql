-- Preserve historical plan content, references and receipts. Old requests
-- cannot be proven equivalent by hashing their derived plan after the fact.
ALTER TABLE collaboration_entry_plans ADD COLUMN request_digest text;
ALTER TABLE collaboration_entry_plans ADD CONSTRAINT collaboration_entry_plan_request_digest_shape
  CHECK (request_digest IS NULL OR request_digest ~ '^sha256:[0-9a-f]{64}$');
