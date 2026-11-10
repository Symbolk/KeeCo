-- Additive identity-mainline state. No account merges or ID rewrites.
-- Flush deferred references from older backfills in the same migration transaction.
SET CONSTRAINTS ALL IMMEDIATE;
-- Directory/member insertion is not registration. Existing mappings are retained.
DROP TRIGGER provision_identity_account ON identity_users;
DROP FUNCTION provision_identity_account();
ALTER TABLE identity_account_sessions ADD COLUMN authenticated_by text NOT NULL DEFAULT 'legacy'
  CHECK (authenticated_by IN ('legacy','password','feishu','local-default'));
ALTER TABLE identity_accounts ADD CONSTRAINT identity_accounts_uuid_v7
  CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') NOT VALID;
ALTER TABLE identity_account_external_identities ADD CONSTRAINT identity_external_binding_uuid_v7
  CHECK (keeco_is_uuid_v7(id)) NOT VALID;

CREATE FUNCTION preserve_account_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Account ID is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER preserve_account_identity BEFORE UPDATE ON identity_accounts
  FOR EACH ROW EXECUTE FUNCTION preserve_account_identity();

CREATE FUNCTION preserve_external_account_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id,NEW.account_id,NEW.provider,NEW.client_id,NEW.open_id,NEW.external_org_id)
     IS DISTINCT FROM ROW(OLD.id,OLD.account_id,OLD.provider,OLD.client_id,OLD.open_id,OLD.external_org_id) THEN
    RAISE EXCEPTION 'External identity ownership is immutable; use verified unlink/bind' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER preserve_external_account_binding BEFORE UPDATE ON identity_account_external_identities
  FOR EACH ROW EXECUTE FUNCTION preserve_external_account_binding();

CREATE TABLE identity_local_defaults (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  account_id text NOT NULL UNIQUE REFERENCES identity_accounts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Short-lived browser-bound identity proof; never a session or bearer credential.
-- No provider access/refresh tokens are retained here.
CREATE TABLE identity_external_login_flows (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  token_hash text NOT NULL UNIQUE,
  browser_hash text NOT NULL,
  config_digest text NOT NULL,
  host_id text NOT NULL,
  subject jsonb NOT NULL,
  remember_me boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_external_login_flows_expiry ON identity_external_login_flows(expires_at);
SET CONSTRAINTS ALL DEFERRED;
