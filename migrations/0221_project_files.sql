-- Project file workspace: a per-project tree of small text files the owner's
-- sessions create and edit through versioned conditional writes. Directories
-- are implicit in paths; versions are per-file monotonic so a stale write
-- conflicts instead of silently clobbering concurrent edits. Rows are
-- tombstoned (deleted_at) rather than dropped, keeping version history
-- monotonic across delete/recreate cycles.
--
-- is_text marks rows whose bytes decode as UTF-8 text (tool writes are always
-- text; workspace sync-back sniffs process output and stores binary as
-- metadata-only rows so text search can safely filter on it).
CREATE TABLE project_files (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  project_id text NOT NULL,
  path text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 512),
  version integer NOT NULL CHECK (version > 0),
  content_digest text NOT NULL,
  content bytea NOT NULL CHECK (octet_length(content) <= 1048576),
  size_bytes integer NOT NULL CHECK (size_bytes >= 0),
  is_text boolean NOT NULL DEFAULT true,
  written_by text NOT NULL REFERENCES identity_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id)
);
-- One row per path per project; a tombstone keeps its version history and is
-- revived (never re-inserted) when the path is written again.
CREATE UNIQUE INDEX project_files_path ON project_files(tenant_id,project_id,path);
-- Alive-only listing and search path; the unique index above serves
-- tenant/project/path lookups including tombstones.
CREATE INDEX project_files_project_alive
  ON project_files(tenant_id,project_id,deleted_at,path)
  WHERE deleted_at IS NULL;

-- Latest workspace facts per project, refreshed by the execution plane after
-- every workspace-touching command (branch/dirty state from git, last command
-- summary). One row per project, upserted; read by the keeco.project-workspace
-- context contributor and the owner workspace API.
CREATE TABLE project_workspace_state (
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  project_id text NOT NULL,
  branch text,
  dirty_files integer NOT NULL DEFAULT 0,
  last_command jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL REFERENCES identity_users(id),
  PRIMARY KEY(tenant_id,project_id),
  FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id)
);
