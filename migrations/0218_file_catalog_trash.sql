-- Removing a personal file from the catalog must preserve pinned session history.
CREATE TABLE file_catalog_trash (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('document', 'attachment')),
  source_id text NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, owner_user_id, source_kind, source_id)
);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON file_catalog_trash
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
