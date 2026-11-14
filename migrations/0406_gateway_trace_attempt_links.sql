-- Preserve session/request correlation after native gateway traces leave hot storage.
-- Request IDs stay unchanged; historical legacy IDs still resolve without this metadata.
ALTER TABLE trace_archive_ledger ADD COLUMN logical_request_id text;
UPDATE trace_archive_ledger l SET logical_request_id=u.logical_request_id
FROM usage_events u WHERE u.tenant_id=l.tenant_id AND u.request_id=l.request_id
  AND u.logical_request_id IS NOT NULL;
CREATE INDEX trace_archive_logical_request ON trace_archive_ledger(tenant_id,logical_request_id)
  WHERE logical_request_id IS NOT NULL;
