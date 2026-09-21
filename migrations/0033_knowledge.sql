-- P16 batch 3: knowledge bases and their document ingestion lifecycle, the
-- net effect of the legacy migrations 0031_capability_domains.sql
-- (knowledge_bases section), 0256_knowledge_documents_and_ownership.sql and
-- 0361_knowledge_document_lifecycle_recovery.sql.
-- Platform rule: no cross-table foreign keys in the new system, so the legacy
-- REFERENCES tenants(id)/knowledge_bases(id) clauses are intentionally dropped
-- (same convention as 0031_memory_stores.sql).
-- The legacy 0264 native-capability provisioning is NOT portable: it targets
-- the legacy capability_definitions/capability_provider_revisions registry,
-- which this platform replaces with the P12 admission chain. Recorded as a
-- deviation in docs/verification/P16.md.
-- The embedded-engine tables (legacy 0392) ship with the engine in batch 4.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

-- owner_user_id NULL => enterprise (tenant-shared) knowledge base; non-NULL =>
-- personal knowledge base owned by a single user. item_count is a
-- denormalised document tally of non-deleted documents (including failures).
CREATE TABLE IF NOT EXISTS knowledge_bases (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9]{12}$'),
  tenant_id text NOT NULL,
  owner_user_id text,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT 'vector',
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  visibility text NOT NULL DEFAULT 'tenant',
  engine_type text NOT NULL DEFAULT '',
  engine_dataset_id text NOT NULL DEFAULT '',
  engine_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'ready',
  item_count integer NOT NULL DEFAULT 0 CHECK (item_count >= 0),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name),
  CONSTRAINT knowledge_bases_visibility_check CHECK (visibility IN ('tenant', 'private')),
  CONSTRAINT knowledge_bases_status_check
    CHECK (status IN ('ready', 'provisioning', 'failed', 'disabled')),
  CONSTRAINT knowledge_bases_ownership_check CHECK (
    (owner_user_id IS NULL AND visibility = 'tenant') OR
    (owner_user_id IS NOT NULL AND visibility = 'private')
  )
);
CREATE INDEX IF NOT EXISTS knowledge_bases_tenant_created_idx
  ON knowledge_bases (tenant_id, created_at DESC);

-- Documents within a knowledge base. The lifecycle is a platform-owned state
-- machine advanced by a worker that forwards bytes to the engine and polls the
-- engine's async parse status. Engine ids are recorded but never
-- authoritative. Deleted rows retain engine identities for durable cleanup
-- (remote_deleted_at) and retrieval exclusion; next_poll_at backs the bounded
-- sweep reservation (legacy FOR UPDATE SKIP LOCKED claim, +2 minutes).
CREATE TABLE IF NOT EXISTS knowledge_documents (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  knowledge_base_id text NOT NULL,
  name text NOT NULL,
  mime_type text NOT NULL DEFAULT '',
  size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  checksum text NOT NULL DEFAULT '',
  uploader_user_id text NOT NULL,
  status text NOT NULL DEFAULT 'uploading',
  parse_progress integer NOT NULL DEFAULT 0 CHECK (parse_progress BETWEEN 0 AND 100),
  engine_document_id text NOT NULL DEFAULT '',
  error text NOT NULL DEFAULT '',
  remote_deleted_at timestamptz,
  next_poll_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(uploader_user_id) BETWEEN 1 AND 256),
  CONSTRAINT knowledge_documents_status_check
    CHECK (status IN ('uploading', 'uploaded', 'parsing', 'indexed', 'failed', 'deleted'))
);

CREATE INDEX IF NOT EXISTS knowledge_documents_kb_created_idx
  ON knowledge_documents (knowledge_base_id, created_at DESC);
CREATE INDEX IF NOT EXISTS knowledge_documents_tenant_created_idx
  ON knowledge_documents (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS knowledge_documents_lifecycle_due_idx
  ON knowledge_documents (next_poll_at, id)
  WHERE status IN ('uploaded','parsing','deleted') AND remote_deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS knowledge_documents_deleted_engine_idx
  ON knowledge_documents (tenant_id, knowledge_base_id, engine_document_id)
  WHERE status = 'deleted';

COMMIT;
