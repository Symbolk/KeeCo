-- P13: artifacts — the shared content-addressed byte store metadata for
-- Document / Knowledge / plugin bundles / skill assets. Bytes live behind the
-- BlobStore port (filesystem adapter now; object storage adapter later).
--   artifacts — tenant-scoped metadata rows; deletion is a tombstone
--               (status='deleted'), rows are never removed. Status machine:
--               uploading → verifying → available | failed → deleted.
-- Idempotency: (tenant_id, idempotency_key) unique when a key is supplied.
CREATE TABLE artifacts (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  name text NOT NULL,
  media_type text NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0,
  digest text,
  status text NOT NULL DEFAULT 'uploading',
  failure_reason text,
  -- Internal content-addressed blob key; NEVER exposed to clients.
  blob_key text,
  idempotency_key text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, idempotency_key),
  CHECK (status IN ('uploading', 'verifying', 'available', 'failed', 'deleted')),
  CHECK (digest IS NULL OR digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (size_bytes >= 0),
  CHECK (length(name) > 0 AND length(name) <= 500),
  CHECK (length(media_type) > 0 AND length(media_type) <= 200)
);

CREATE INDEX artifacts_tenant_status ON artifacts (tenant_id, status, created_at);
-- GC sweep: collectable rows still pinning a blob key.
CREATE INDEX artifacts_blob_key ON artifacts (blob_key) WHERE blob_key IS NOT NULL;
