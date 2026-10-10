-- Explicit project materials: version-pinned references the project owner
-- added. Joining a project never copies content or transfers ownership;
-- every read rechecks the owner and the source document again.
CREATE TABLE project_materials (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  project_id text NOT NULL,
  kind text NOT NULL DEFAULT 'document' CHECK (kind IN ('document')),
  document_id text NOT NULL,
  pinned_version integer NOT NULL CHECK (pinned_version > 0),
  pinned_digest text NOT NULL,
  format text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 300),
  added_by text NOT NULL REFERENCES identity_users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id)
);
-- One reference per source document per project; re-adding after removal
-- re-pins the current version on the same row.
CREATE UNIQUE INDEX project_materials_document
  ON project_materials(tenant_id,project_id,document_id);
CREATE INDEX project_materials_project
  ON project_materials(tenant_id,project_id,added_at DESC,id);
-- Retry keys for material adds, mirroring project_commands.
CREATE TABLE project_material_commands (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  command_key text NOT NULL,
  digest text NOT NULL,
  material_id text NOT NULL REFERENCES project_materials(id),
  PRIMARY KEY(tenant_id,owner_user_id,command_key)
);
