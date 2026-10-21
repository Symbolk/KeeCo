-- Call/source identifiers are execution provenance, never KeeCo entity IDs.
-- Existing surfaces keep their identity and references; new tool publications
-- allocate UUID v7 once on the backend, including concurrent/restarted retries.
CREATE TABLE genui_surface_identities (
  tenant_id text NOT NULL,
  session_id text NOT NULL,
  source_call_id text NOT NULL,
  surface_id text NOT NULL UNIQUE,
  PRIMARY KEY (tenant_id,session_id,source_call_id)
);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON genui_surface_identities FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
