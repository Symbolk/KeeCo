-- Preserve provenance on the original immutable candidate. Legacy rows remain unproven.
ALTER TABLE agent_candidates ADD COLUMN source_evidence jsonb;
ALTER TABLE agent_candidates ADD CONSTRAINT agent_candidates_source_evidence_object
  CHECK (source_evidence IS NULL OR jsonb_typeof(source_evidence) = 'object');
