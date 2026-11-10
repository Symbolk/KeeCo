-- File bytes belong to the document object store. Preserve legacy inline rows
-- until verified objects can be published and their references committed.
ALTER TABLE document_revisions ALTER COLUMN content DROP NOT NULL;
ALTER TABLE document_revisions ADD COLUMN content_ref jsonb;
ALTER TABLE document_revisions ADD CONSTRAINT document_revision_content_location
  CHECK ((content IS NOT NULL AND content_ref IS NULL) OR
    (content IS NULL AND content_ref IS NOT NULL AND
     content_ref->>'storage' = 'document-object-v1' AND
     content_ref->>'digest' = content_digest AND
     (content_ref->>'bytes')::bigint BETWEEN 1 AND 20971520));
ALTER TABLE document_proposals ALTER COLUMN content DROP NOT NULL;
ALTER TABLE document_proposals ADD COLUMN content_ref jsonb;
ALTER TABLE document_proposals ADD CONSTRAINT document_proposal_content_location
  CHECK ((content IS NOT NULL AND content_ref IS NULL) OR
    (content IS NULL AND content_ref IS NOT NULL AND
     content_ref->>'storage' = 'document-object-v1' AND
     (content_ref->>'bytes')::bigint BETWEEN 1 AND 20971520));
COMMENT ON TABLE document_revisions IS
  'Immutable document version indexes; content_ref addresses verified file bytes. Inline content is legacy read/migration only.';
