-- Recreating a removed tenant subject must not reuse a previous account.
-- Keep existing account links intact and change only future provisioning.
CREATE OR REPLACE FUNCTION provision_identity_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE account_key text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity_account_memberships WHERE user_id = NEW.id) THEN
    account_key := 'acct_' || gen_random_uuid()::text;
    INSERT INTO identity_accounts(id) VALUES (account_key);
    INSERT INTO identity_account_memberships(user_id, account_id, tenant_id)
      VALUES (NEW.id, account_key, NEW.tenant_id);
  END IF;
  RETURN NEW;
END;
$$;
