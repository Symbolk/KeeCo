-- Configuration is owned by the existing unified account, never by a device or tenant.
-- No worker is started and no resource grant is created by this migration.
CREATE TABLE companion_settings (
  account_id text PRIMARY KEY REFERENCES identity_accounts(id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision > 0),
  settings text NOT NULL,
  updated_at text NOT NULL
);
