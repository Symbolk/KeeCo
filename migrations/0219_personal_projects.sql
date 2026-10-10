-- Personal projects group durable work; they do not own an execution environment.
CREATE TABLE projects (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  owner_account_id text NOT NULL REFERENCES identity_accounts(id),
  owner_user_id text NOT NULL REFERENCES identity_users(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 12000),
  lifecycle text NOT NULL DEFAULT 'active' CHECK (lifecycle IN ('active','archived')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id)
);
CREATE INDEX projects_owner ON projects(tenant_id,owner_user_id,updated_at DESC,id);
CREATE TABLE project_commands (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  command_key text NOT NULL,
  digest text NOT NULL,
  project_id text NOT NULL REFERENCES projects(id),
  PRIMARY KEY(tenant_id,owner_user_id,command_key)
);
CREATE TABLE project_sessions (
  session_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  project_id text NOT NULL,
  linked_by text NOT NULL REFERENCES identity_users(id),
  linked_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id),
  FOREIGN KEY(session_id,tenant_id) REFERENCES sessions(id,tenant_id) ON DELETE CASCADE
);
CREATE INDEX project_sessions_project ON project_sessions(tenant_id,project_id,session_id);
