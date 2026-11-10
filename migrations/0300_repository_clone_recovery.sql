-- A successful download receipt is distinct from project publication.
-- Older jobs lack this proof and cannot be automatically promoted to complete downloads.
ALTER TABLE repository_clone_jobs ADD COLUMN repository TEXT;
ALTER TABLE repository_clone_jobs ADD COLUMN download_identity TEXT;
