-- keeco-independent-migration
-- Additive hotfix: does not depend on the unpublished 0242–0249 migrations.
-- OAuth authority belongs to the independent account, not an enterprise or
-- a disposable personal storage subject. Historical user bindings stay intact.
CREATE TABLE identity_account_external_identities (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES identity_accounts(id),
  provider text NOT NULL CHECK (provider='feishu'),
  client_id text NOT NULL CHECK (client_id<>''),
  open_id text NOT NULL CHECK (open_id<>''),
  external_org_id text NOT NULL DEFAULT '',
  email_snapshot text NOT NULL DEFAULT '',
  display_name_snapshot text NOT NULL DEFAULT '',
  bound_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(provider,client_id,open_id)
);
CREATE INDEX identity_account_external_account ON identity_account_external_identities(account_id);
