CREATE TABLE mcp_application_approvals (
  id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
  installation_id TEXT NOT NULL, component_key TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0), record_json TEXT NOT NULL,
  UNIQUE(owner_kind,owner_id,installation_id,component_key)
);
