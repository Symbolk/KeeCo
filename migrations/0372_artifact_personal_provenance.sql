ALTER TABLE artifacts ADD COLUMN personal_source text CHECK (personal_source IS NULL OR personal_source='personal-file-v1');
-- Upgrade only the existing trusted managed-import and Document publication records.
UPDATE artifacts SET personal_source='personal-file-v1'
WHERE recovery_policy='retire-on-interruption'
   OR left(idempotency_key,length('document-host:' || created_by || ':'))='document-host:' || created_by || ':';
