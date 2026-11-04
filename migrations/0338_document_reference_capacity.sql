-- File capacity is enforced by the storage/processing owner at admission time.
-- SQL holds index facts only; the safe integer bound preserves exact byte counts
-- in the shared JavaScript protocol and is not an Office document-size policy.
ALTER TABLE document_revisions DROP CONSTRAINT document_revision_content_location;
ALTER TABLE document_revisions ADD CONSTRAINT document_revision_content_location
  CHECK ((content IS NOT NULL AND content_ref IS NULL) OR
    (content IS NULL AND content_ref IS NOT NULL AND
     content_ref->>'storage' = 'document-object-v1' AND
     content_ref->>'digest' = content_digest AND
     (content_ref->>'bytes')::bigint BETWEEN 1 AND 9007199254740991));
ALTER TABLE document_proposals DROP CONSTRAINT document_proposal_content_location;
ALTER TABLE document_proposals ADD CONSTRAINT document_proposal_content_location
  CHECK ((content IS NOT NULL AND content_ref IS NULL) OR
    (content IS NULL AND content_ref IS NOT NULL AND
     content_ref->>'storage' = 'document-object-v1' AND
     (content_ref->>'bytes')::bigint BETWEEN 1 AND 9007199254740991));
