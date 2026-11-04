-- Account-owned immutable release selections. Installation does not confer execution/resource permission.
CREATE TABLE workflow_account_installations (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  account_id text NOT NULL,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows(id) ON DELETE RESTRICT,
  release_id text NOT NULL REFERENCES workflow_production_releases(id) ON DELETE RESTRICT,
  runtime_revision_id text NOT NULL REFERENCES workflow_runtime_revisions(id) ON DELETE RESTRICT,
  runtime_revision_digest text NOT NULL CHECK (runtime_revision_digest ~ '^sha256:[a-f0-9]{64}$'),
  status text NOT NULL CHECK (status IN ('installed','removed')),
  version integer NOT NULL CHECK (version > 0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE(account_id, workflow_id)
);
CREATE INDEX workflow_account_installations_page ON workflow_account_installations(account_id, id DESC);
