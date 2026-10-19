-- Account-wide availability is independent of grants and enterprise ceilings.
CREATE TABLE account_capability_settings (
  account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  capability text NOT NULL,
  enabled boolean NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id,capability)
);
CREATE TABLE account_capability_setting_events (
  id text PRIMARY KEY CHECK(keeco_is_uuid_v7(id)),
  account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  capability text NOT NULL,
  enabled boolean NOT NULL,
  revision integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
