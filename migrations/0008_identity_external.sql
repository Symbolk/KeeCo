-- S2 legacy identity migration support: preserve the old system's external
-- (OAuth) identity bindings — Feishu today — as data, without wiring them into
-- authentication (OAuth channels stay disabled by contract). The migration map
-- is the reconciliation audit trail and makes `db migrate-identity` safely
-- re-runnable.
CREATE TABLE identity_external_identities (
  id text PRIMARY KEY,
  identity_user_id text NOT NULL REFERENCES identity_users (id),
  legacy_user_id text NOT NULL,
  provider text NOT NULL,
  open_id text NOT NULL,
  union_id text NOT NULL,
  email_snapshot text NOT NULL,
  display_name_snapshot text NOT NULL,
  external_org_id text NOT NULL,
  bound_at timestamptz NOT NULL,
  migrated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT identity_external_unique UNIQUE (provider, open_id)
);
CREATE INDEX identity_external_user_idx ON identity_external_identities (identity_user_id);

CREATE TABLE identity_migration_map (
  legacy_user_id text PRIMARY KEY,
  identity_user_id text REFERENCES identity_users (id),
  email text NOT NULL,
  -- migrated | skipped-duplicate | skipped-deleted
  action text NOT NULL,
  reason text,
  migrated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_migration_map_email_idx ON identity_migration_map (email);
