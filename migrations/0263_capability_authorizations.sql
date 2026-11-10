-- Account-owned delegation, independent of installation and one-call approvals.
CREATE TABLE capability_authorizations (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  executor_key text NOT NULL,
  capability text NOT NULL,
  scope jsonb NOT NULL,
  scope_digest text NOT NULL,
  source_run_id text,
  source_call_id text,
  revoked_at timestamptz,
  expires_at timestamptz,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id,executor_key,capability,scope_digest)
);
CREATE TABLE capability_authorization_events (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  authorization_id text NOT NULL REFERENCES capability_authorizations(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  action text NOT NULL CHECK(action IN ('grant','revoke')),
  revision integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE capability_enterprise_policies (
  tenant_id text NOT NULL REFERENCES identity_tenants(id) ON DELETE CASCADE,
  capability text NOT NULL,
  allow_use boolean NOT NULL DEFAULT true,
  allow_delegation boolean NOT NULL DEFAULT true,
  allow_persistent boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,capability)
);

CREATE TABLE capability_enterprise_policy_events (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  tenant_id text NOT NULL REFERENCES identity_tenants(id) ON DELETE CASCADE,
  capability text NOT NULL,
  policy jsonb NOT NULL,
  revision integer NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Backend-assigned UUID v7 seed; code is a business alias, never an entity ID.
INSERT INTO identity_permissions(id,code,name) VALUES
 ('01a1482b-d783-72b8-9012-f7e88f209547','capability.policy.manage','Manage enterprise agent delegation policies');
INSERT INTO identity_role_permissions(role_id,permission_id)
 SELECT r.id,p.id FROM identity_roles r CROSS JOIN identity_permissions p
 WHERE r.code IN ('system_admin','tenant_admin') AND p.code='capability.policy.manage';
