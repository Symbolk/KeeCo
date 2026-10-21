-- Keep resource identities and retained contents independent of reusable paths.
DROP INDEX project_files_path;
CREATE UNIQUE INDEX project_files_alive_path ON project_files(tenant_id,project_id,path) WHERE deleted_at IS NULL;
CREATE INDEX project_files_path_history ON project_files(tenant_id,project_id,path,version DESC);
CREATE TABLE project_directories (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  project_id text NOT NULL,
  path text NOT NULL CHECK(char_length(path) BETWEEN 1 AND 512),
  revision integer NOT NULL DEFAULT 1 CHECK(revision > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id)
);
CREATE UNIQUE INDEX project_directories_alive_path ON project_directories(tenant_id,project_id,path) WHERE deleted_at IS NULL;
CREATE TABLE project_file_path_revisions (
  tenant_id text NOT NULL,
  project_id text NOT NULL,
  path text NOT NULL,
  version integer NOT NULL CHECK(version > 0),
  PRIMARY KEY(tenant_id,project_id,path),
  FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id)
);
INSERT INTO project_file_path_revisions SELECT tenant_id,project_id,path,max(version) FROM project_files GROUP BY tenant_id,project_id,path;
