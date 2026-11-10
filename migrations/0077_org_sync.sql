CREATE TABLE org_sync_snapshots (
  tenant_id text NOT NULL,
  digest text NOT NULL,
  provider text NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, digest)
);
CREATE TABLE org_sync_operations (
  tenant_id text NOT NULL,
  idempotency_key text NOT NULL,
  request_digest text NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (tenant_id, idempotency_key)
);
CREATE TABLE org_sync_teams (
  tenant_id text NOT NULL,
  provider text NOT NULL,
  external_id text NOT NULL,
  team_id text NOT NULL REFERENCES teams(id),
  PRIMARY KEY (tenant_id, provider, external_id)
);
CREATE TABLE org_sync_memberships (
  tenant_id text NOT NULL,
  provider text NOT NULL,
  team_id text NOT NULL REFERENCES teams(id),
  user_id text NOT NULL REFERENCES identity_users(id),
  PRIMARY KEY (tenant_id, provider, team_id, user_id)
);
ALTER TABLE teams ADD COLUMN parent_team_id text REFERENCES teams(id);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON org_sync_snapshots FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON org_sync_operations FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON org_sync_teams FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON org_sync_memberships FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
