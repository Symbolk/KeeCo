-- Office template catalog. Bytes stay in the attachment store; these rows are the
-- digest reference and the external pin that keeps those bytes from being collected.
CREATE TABLE office_templates (
  id text PRIMARY KEY,
  tenant_id text NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 128),
  key text NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '',
  format text NOT NULL CHECK (format IN ('pptx', 'docx', 'xlsx')),
  kind text NOT NULL CHECK (kind IN ('theme', 'template')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  tags text NOT NULL DEFAULT '[]',
  latest_revision_id text,
  created_by text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  UNIQUE (tenant_id, key),
  CHECK (key ~ '^[a-z][a-z0-9_.-]{0,127}$')
);

CREATE TABLE office_template_revisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  template_id text NOT NULL REFERENCES office_templates (id),
  revision_number bigint NOT NULL CHECK (revision_number >= 1),
  format text NOT NULL CHECK (format IN ('pptx', 'docx', 'xlsx')),
  digest text NOT NULL CHECK (digest ~ '^sha256:[0-9a-f]{64}$'),
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  artifact_id text NOT NULL,
  manifest text,
  manifest_digest text,
  manifest_status text NOT NULL CHECK (manifest_status IN ('pending', 'confirmed')),
  preview_pages integer NOT NULL DEFAULT 0 CHECK (preview_pages >= 0),
  revoked integer NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  created_by text NOT NULL,
  created_at text NOT NULL,
  UNIQUE (tenant_id, template_id, revision_number)
);

CREATE TABLE office_template_uses (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  document_id text NOT NULL,
  template_id text NOT NULL,
  revision_id text NOT NULL,
  digest text NOT NULL,
  created_at text NOT NULL,
  PRIMARY KEY (tenant_id, owner_user_id, document_id)
);

CREATE INDEX office_template_revisions_template
  ON office_template_revisions (tenant_id, template_id, revision_number);
CREATE INDEX office_template_revisions_digest ON office_template_revisions (digest);
