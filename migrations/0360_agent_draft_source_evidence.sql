-- The existing draft owns its source history. NULL preserves incomplete legacy history.
-- Do not infer provenance or service permission from created_by or installed_by.
ALTER TABLE agent_drafts ADD COLUMN source_evidence jsonb;
ALTER TABLE agent_drafts ADD CONSTRAINT agent_drafts_source_evidence_object
  CHECK (source_evidence IS NULL OR jsonb_typeof(source_evidence) = 'object');
