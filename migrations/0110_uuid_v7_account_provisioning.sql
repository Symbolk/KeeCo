-- Keep the database-side account provisioning fallback aligned with KeeCo's
-- unprefixed UUID v7 entity IDs. Existing account IDs remain readable until
-- the separate, referentially complete data cutover.
CREATE OR REPLACE FUNCTION keeco_uuid_v7() RETURNS uuid LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  milliseconds_hex text;
  raw_random text;
  random_hex text;
  variant_hex text;
BEGIN
  milliseconds_hex := lpad(to_hex(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint), 12, '0');
  raw_random := replace(gen_random_uuid()::text, '-', '');
  -- Skip the fixed version/variant nibbles in the random UUID before taking 80 bits.
  random_hex := substr(substr(raw_random, 1, 12) || substr(raw_random, 18, 15), 1, 20);
  variant_hex := to_hex(((get_byte(decode(random_hex, 'hex'), 2) >> 4) & 3) | 8);
  RETURN (
    substr(milliseconds_hex, 1, 8) || '-' ||
    substr(milliseconds_hex, 9, 4) || '-7' ||
    substr(random_hex, 2, 3) || '-' ||
    variant_hex || substr(random_hex, 6, 3) || '-' ||
    substr(random_hex, 9, 12)
  )::uuid;
END;
$$;

CREATE OR REPLACE FUNCTION provision_identity_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE account_key text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity_account_memberships WHERE user_id = NEW.id) THEN
    account_key := keeco_uuid_v7()::text;
    INSERT INTO identity_accounts(id) VALUES (account_key);
    INSERT INTO identity_account_memberships(user_id, account_id, tenant_id)
      VALUES (NEW.id, account_key, NEW.tenant_id);
  END IF;
  RETURN NEW;
END;
$$;
