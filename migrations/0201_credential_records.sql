-- Plugin-owned credential records. The address is <scope>/<id>: scope is the
-- plugin, id is that plugin's installation handle. The payload is opaque to
-- this table and is sealed by the application secrets box. Configuration
-- surfaces read presence from the row and never the ciphertext.
-- channel_credentials remains the historical plaintext plane. New channel
-- configuration is a record here; ingress still resolves an old row when no
-- record exists.

CREATE TABLE IF NOT EXISTS credential_records (
  tenant_id text NOT NULL,
  scope text NOT NULL,
  record_id text NOT NULL,
  sealed_payload text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, scope, record_id)
);

-- Webhook ingress has no tenant yet, so it looks up the single row for one
-- scope and installation. More than one row is left for the reader to reject.
CREATE INDEX IF NOT EXISTS credential_records_scope_record
  ON credential_records (scope, record_id);
