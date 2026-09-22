CREATE TABLE org_sync_sources (
  tenant_id text NOT NULL,
  provider text NOT NULL,
  external_org_id text NOT NULL,
  PRIMARY KEY (tenant_id, provider)
);
CREATE TABLE org_sync_users (
  tenant_id text NOT NULL,
  provider text NOT NULL,
  external_id text NOT NULL,
  user_id text NOT NULL REFERENCES identity_users(id),
  PRIMARY KEY (tenant_id, provider, external_id),
  UNIQUE (tenant_id, provider, user_id)
);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON org_sync_sources FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON org_sync_users FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
