-- P14 batch 1: provider-neutral document authority (legacy 0344 + 0402 +
-- 0403 + 0404 merged). The legacy migration copied historical rows from the
-- 0298 office_* tables; this platform creates a fresh database, so only the
-- final structure is kept, field by field. Digests are bare lowercase hex
-- sha256 (no schema prefix) — the legacy document stance.
CREATE TABLE document_revisions (
  tenant_id text NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 128),
  owner_user_id text NOT NULL CHECK (length(owner_user_id) BETWEEN 1 AND 128),
  document_id text NOT NULL CHECK (length(document_id) BETWEEN 1 AND 128),
  version bigint NOT NULL CHECK (version > 0),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 20971520),
  content_digest text NOT NULL CHECK (content_digest ~ '^[a-f0-9]{64}$'),
  format text NOT NULL DEFAULT '' CHECK (length(format) <= 32),
  source_name text NOT NULL DEFAULT '' CHECK (octet_length(source_name) <= 255),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, owner_user_id, document_id, version)
);

CREATE TABLE document_proposals (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  document_id text NOT NULL,
  proposal_id text NOT NULL CHECK (length(proposal_id) BETWEEN 1 AND 128),
  base_version bigint NOT NULL,
  proposal_digest text NOT NULL CHECK (proposal_digest ~ '^[a-f0-9]{64}$'),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 20971520),
  metadata jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'committed', 'partially_committed', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, owner_user_id, document_id, proposal_id),
  FOREIGN KEY (tenant_id, owner_user_id, document_id, base_version)
    REFERENCES document_revisions (tenant_id, owner_user_id, document_id, version)
    ON DELETE RESTRICT
);

CREATE TABLE document_receipts (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  document_id text NOT NULL,
  request_key text NOT NULL CHECK (length(request_key) BETWEEN 1 AND 128),
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, owner_user_id, document_id, request_key)
);

COMMENT ON TABLE document_revisions IS
  'Immutable versioned document bytes per (tenant, owner); version CAS is enforced by the store advisory lock.';
COMMENT ON TABLE document_proposals IS
  'Human-review proposals bound to a base revision; status transitions out of pending require full row identity.';
COMMENT ON TABLE document_receipts IS
  'Mandatory idempotency receipt per commit; same key with a different digest is a conflict.';
