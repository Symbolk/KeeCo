-- Original trusted creation and exact revision build facts belong to the existing Skill authority.
-- Historical/imported rows deliberately remain NULL; no provenance retrofit.
ALTER TABLE skills ADD COLUMN creation_evidence jsonb;
ALTER TABLE skill_revisions ADD COLUMN native_build jsonb;
