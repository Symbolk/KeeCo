-- Preserve installed fingerprint uniqueness: subsequent actors link the existing receipt.
ALTER TABLE skill_hub_acquisitions DROP CONSTRAINT skill_hub_acquisitions_status_check;
ALTER TABLE skill_hub_acquisitions ADD CONSTRAINT skill_hub_acquisitions_status_check
  CHECK (status IN ('previewing', 'previewed', 'confirming', 'installed', 'linked', 'failed'));
ALTER TABLE skill_hub_acquisitions
  ADD COLUMN declared_digest text CHECK (declared_digest IS NULL OR declared_digest ~ '^sha256:[0-9a-f]{64}$'),
  ADD COLUMN preview_manifest_digest text CHECK (preview_manifest_digest IS NULL OR preview_manifest_digest ~ '^sha256:[0-9a-f]{64}$');
-- Old rows intentionally retain NULL: archive bytes are not a hub declaration,
-- and pre-migration previews must be previewed again before confirmation.
