-- Verified draft inputs are separate from committed document history.
CREATE TABLE document_draft_snapshots (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  document_id text NOT NULL,
  snapshot_id text NOT NULL CHECK (snapshot_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  base_version bigint NOT NULL CHECK (base_version > 0),
  base_digest text NOT NULL CHECK (base_digest ~ '^[a-f0-9]{64}$'),
  draft_sequence bigint NOT NULL CHECK (draft_sequence >= 0 AND draft_sequence <= 9007199254740991),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 20971520),
  content_digest text NOT NULL CHECK (content_digest ~ '^[a-f0-9]{64}$'),
  format text NOT NULL CHECK (format IN ('pptx','docx','xlsx','pdf','markdown','text','code')),
  source_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + interval '24 hours'),
  PRIMARY KEY (tenant_id, owner_user_id, document_id, snapshot_id),
  FOREIGN KEY (tenant_id, owner_user_id, document_id, base_version)
    REFERENCES document_revisions (tenant_id, owner_user_id, document_id, version) ON DELETE RESTRICT
);
CREATE INDEX document_draft_snapshots_expiry ON document_draft_snapshots (expires_at);
COMMENT ON TABLE document_draft_snapshots IS 'Owner-bound immutable verified draft inputs; snapshot creation does not commit a document version.';
