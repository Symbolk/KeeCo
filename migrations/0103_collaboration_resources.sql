-- Catalog metadata owns references, never the independently owned source bytes.
CREATE UNIQUE INDEX collaborations_tenant_id_key ON collaborations (tenant_id, id);
CREATE TABLE collaboration_resources (
  tenant_id text NOT NULL,
  collaboration_id text NOT NULL,
  id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('artifact', 'material')),
  source_kind text NOT NULL CHECK (source_kind IN ('document', 'attachment')),
  source_id text NOT NULL,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  snapshot jsonb NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, collaboration_id, id),
  UNIQUE (tenant_id, collaboration_id, kind, source_kind, source_id),
  FOREIGN KEY (tenant_id, collaboration_id) REFERENCES collaborations (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX collaboration_resources_page ON collaboration_resources (tenant_id, collaboration_id, updated_at DESC, id);
CREATE TABLE collaboration_resource_revisions (
  tenant_id text NOT NULL,
  collaboration_id text NOT NULL,
  resource_id text NOT NULL,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  snapshot jsonb NOT NULL,
  PRIMARY KEY (tenant_id, collaboration_id, resource_id, revision),
  FOREIGN KEY (tenant_id, collaboration_id, resource_id) REFERENCES collaboration_resources (tenant_id, collaboration_id, id) ON DELETE CASCADE
);
CREATE TABLE collaboration_resource_commands (
  tenant_id text NOT NULL,
  collaboration_id text NOT NULL,
  actor_id text NOT NULL,
  request_id text NOT NULL,
  digest text NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (tenant_id, collaboration_id, actor_id, request_id),
  FOREIGN KEY (tenant_id, collaboration_id) REFERENCES collaborations (tenant_id, id) ON DELETE CASCADE
);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON collaboration_resources FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON collaboration_resource_revisions FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON collaboration_resource_commands FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
