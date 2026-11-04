-- Keep the original ciphertext and its AAD address independently of later reauthorization.
-- Populated only by the connection owner's explicit, serialized migration operation.
CREATE TABLE connection_legacy_migrations (
  connection_id TEXT PRIMARY KEY,
  migration_id TEXT NOT NULL UNIQUE,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('account','local-owner')),
  owner_id TEXT NOT NULL,
  source_format TEXT NOT NULL CHECK (source_format='sealed-connection-v1'),
  source_sealed_payload TEXT NOT NULL,
  source_updated_at TEXT NOT NULL,
  source_created_at TEXT NOT NULL,
  source_status TEXT NOT NULL CHECK (source_status IN ('active','expired','revoked')),
  source_credential_revision INTEGER NOT NULL CHECK (source_credential_revision>0),
  account_label TEXT NOT NULL,
  mapped_operations TEXT NOT NULL,
  created_at TEXT NOT NULL
);
