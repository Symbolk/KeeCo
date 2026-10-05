-- Per-tenant sealed API keys for configured Skill Hub sources. Plaintext
-- keys never live in YAML or the database: the column stores the legacy
-- AES-256-GCM SecretsBox ciphertext, and plaintext exists only inside a
-- hub request. Zero rows is the honest "anonymous access" state; a row that
-- fails to decrypt surfaces as an auth error instead of silently degrading
-- to anonymous.
CREATE TABLE skill_hub_source_credentials (
  tenant_id text NOT NULL,
  source_key text NOT NULL,
  credential_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, source_key)
);
