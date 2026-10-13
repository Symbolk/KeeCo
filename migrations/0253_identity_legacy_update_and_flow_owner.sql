-- Forward-only correction to the applied identity mainline schema.
-- Preserve legacy account IDs and every existing account/reference.
SET CONSTRAINTS ALL IMMEDIATE;

-- NOT VALID checks still run on UPDATE. Validate new IDs on INSERT instead,
-- so an existing legacy account can change metadata without changing its ID.
ALTER TABLE identity_accounts DROP CONSTRAINT identity_accounts_uuid_v7;
CREATE OR REPLACE FUNCTION preserve_account_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' AND NOT keeco_is_uuid_v7(NEW.id) THEN
    RAISE EXCEPTION 'New account ID must be lowercase UUID v7' USING ERRCODE='23514';
  ELSIF TG_OP='UPDATE' AND NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Account ID is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER preserve_account_identity ON identity_accounts;
CREATE TRIGGER preserve_account_identity BEFORE INSERT OR UPDATE ON identity_accounts
  FOR EACH ROW EXECUTE FUNCTION preserve_account_identity();

ALTER TABLE identity_external_login_flows
  ADD CONSTRAINT identity_external_login_flows_host_id_fkey
  FOREIGN KEY (host_id) REFERENCES platform_login_hosts(id) ON DELETE CASCADE;
SET CONSTRAINTS ALL DEFERRED;
