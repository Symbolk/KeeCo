-- P16 batch 4: embedded knowledge engine storage, a verbatim port of the
-- legacy migration 0392_embedded_knowledge_engine.sql.
-- Platform rule: no cross-table foreign keys in the new system, so the legacy
-- REFERENCES embedded_knowledge_datasets(id)/embedded_knowledge_documents(id)
-- ON DELETE CASCADE clauses are intentionally dropped; the engine deletes
-- chunks and documents explicitly (same convention as 0031_memory_stores.sql).

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE TABLE IF NOT EXISTS embedded_knowledge_datasets (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS embedded_knowledge_documents (
  id text PRIMARY KEY,
  dataset_id text NOT NULL,
  name text NOT NULL,
  mime_type text NOT NULL,
  source_content bytea NOT NULL,
  status text NOT NULL CHECK (status IN ('uploaded','parsing','indexed','failed')),
  error text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS embedded_knowledge_documents_dataset_idx
  ON embedded_knowledge_documents(dataset_id, created_at, id);

CREATE TABLE IF NOT EXISTS embedded_knowledge_chunks (
  id text PRIMARY KEY,
  dataset_id text NOT NULL,
  document_id text NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  content text NOT NULL CHECK (length(trim(content)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(document_id, ordinal)
);

CREATE INDEX IF NOT EXISTS embedded_knowledge_chunks_dataset_idx
  ON embedded_knowledge_chunks(dataset_id, document_id, ordinal);

COMMIT;
