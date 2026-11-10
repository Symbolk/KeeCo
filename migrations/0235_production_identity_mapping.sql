-- Explicit source identities; an email match is never an account merge.
CREATE TABLE identity_tenant_migration_map (
  source_schema text NOT NULL,
  legacy_tenant_id text NOT NULL,
  identity_tenant_id text NOT NULL UNIQUE REFERENCES identity_tenants(id),
  PRIMARY KEY (source_schema, legacy_tenant_id)
);

CREATE TABLE identity_team_migration_map (
  source_schema text NOT NULL,
  legacy_team_id text NOT NULL,
  team_id text NOT NULL UNIQUE REFERENCES teams(id),
  PRIMARY KEY (source_schema, legacy_team_id)
);

-- Retain the original directory state and primary-team billing selection.
ALTER TABLE teams
  ADD COLUMN status text NOT NULL DEFAULT 'active',
  ADD COLUMN deleted boolean NOT NULL DEFAULT false;
ALTER TABLE team_members ADD COLUMN is_primary boolean NOT NULL DEFAULT false;

-- Department names are unique among siblings, not across an organization.
-- Deferred checking allows an atomic directory import to wire parents after
-- allocating every authoritative team ID.
ALTER TABLE teams DROP CONSTRAINT teams_tenant_id_name_key;
ALTER TABLE teams ADD CONSTRAINT teams_sibling_name
  UNIQUE NULLS NOT DISTINCT (tenant_id, parent_team_id, name)
  DEFERRABLE INITIALLY DEFERRED;

-- Retained after a membership is removed: re-running an import must not
-- resurrect access that an administrator has revoked.
CREATE TABLE identity_membership_migration_map (
  source_schema text NOT NULL,
  legacy_team_id text NOT NULL,
  legacy_user_id text NOT NULL,
  PRIMARY KEY (source_schema, legacy_team_id, legacy_user_id)
);

CREATE TABLE gateway_key_migration_map (
  source_schema text NOT NULL,
  legacy_key_id text NOT NULL,
  gateway_key_id text NOT NULL UNIQUE REFERENCES gateway_api_keys(id),
  PRIMARY KEY (source_schema, legacy_key_id)
);
