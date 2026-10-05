-- A team is a stable work/resource scope. Joining an enterprise changes its
-- governance relationship, never its identity or the ownership of old assets.
ALTER TABLE identity_tenants DROP CONSTRAINT identity_tenants_kind_check;
ALTER TABLE identity_tenants ADD CONSTRAINT identity_tenants_kind_check
  CHECK (kind IN ('personal', 'organization', 'team'));

CREATE TABLE identity_team_spaces (
  tenant_id text PRIMARY KEY REFERENCES identity_tenants(id),
  organization_id text REFERENCES identity_tenants(id),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (organization_id IS NULL OR organization_id <> tenant_id)
);
CREATE TABLE identity_team_invitations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES identity_team_spaces(tenant_id),
  token_hash text NOT NULL UNIQUE,
  created_by text NOT NULL REFERENCES identity_users(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  accepted_by text REFERENCES identity_account_memberships(user_id),
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((accepted_by IS NULL) = (accepted_at IS NULL))
);
CREATE INDEX identity_team_invitations_team ON identity_team_invitations(tenant_id);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON identity_team_spaces
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON identity_team_invitations
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
