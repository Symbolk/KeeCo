-- User-visible directories are metadata, independent of RustFS/S3 blob keys.
-- Sources retain their original Document / attachment identity and authority.
CREATE TABLE file_directories (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  id text NOT NULL,
  parent_id text,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255 AND name NOT IN ('.', '..') AND name !~ '[/\\]'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, owner_user_id, id),
  FOREIGN KEY (tenant_id, owner_user_id, parent_id)
    REFERENCES file_directories (tenant_id, owner_user_id, id),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX file_directory_names ON file_directories
  (tenant_id, owner_user_id, COALESCE(parent_id, ''), name);
CREATE TABLE file_placements (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('attachment', 'document')),
  source_id text NOT NULL,
  parent_id text,
  name text,
  PRIMARY KEY (tenant_id, owner_user_id, source_kind, source_id),
  FOREIGN KEY (tenant_id, owner_user_id, parent_id)
    REFERENCES file_directories (tenant_id, owner_user_id, id),
  CHECK (name IS NULL OR (length(name) BETWEEN 1 AND 255 AND name NOT IN ('.', '..') AND name !~ '[/\\]'))
);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON file_directories
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON file_placements
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
