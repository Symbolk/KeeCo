-- Device identity belongs to the account, independently of organization membership.
CREATE TABLE identity_login_devices (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  key_hash text,
  user_agent text,
  first_ip text,
  last_ip text,
  first_login_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  is_primary boolean NOT NULL DEFAULT false,
  blocked_at timestamptz,
  UNIQUE(account_id, key_hash),
  CHECK (NOT is_primary OR blocked_at IS NULL)
);
CREATE UNIQUE INDEX identity_login_devices_one_primary ON identity_login_devices(account_id) WHERE is_primary;
ALTER TABLE identity_sessions ADD COLUMN device_id text REFERENCES identity_login_devices(id);
ALTER TABLE identity_account_sessions ADD COLUMN device_id text REFERENCES identity_login_devices(id);
CREATE INDEX identity_sessions_device ON identity_sessions(device_id);
CREATE INDEX identity_account_sessions_device ON identity_account_sessions(device_id);
-- Preserve each historical session and its provenance. Do not guess that equal
-- IPs or user agents identify the same device; browsers claim their cookie later.
DO $$
DECLARE historical record; device_key text;
BEGIN
  FOR historical IN
    SELECT s.id,m.account_id,s.user_agent,s.ip,s.created_at,false AS independent
    FROM identity_sessions s JOIN identity_account_memberships m ON m.user_id=s.user_id
    UNION ALL
    SELECT s.id,s.account_id,s.user_agent,s.ip,s.created_at,true
    FROM identity_account_sessions s
    ORDER BY created_at,id
  LOOP
    device_key := keeco_uuid_v7()::text;
    INSERT INTO identity_login_devices(id,account_id,user_agent,first_ip,last_ip,first_login_at,last_login_at,last_seen_at,is_primary)
    VALUES(device_key,historical.account_id,historical.user_agent,historical.ip,historical.ip,historical.created_at,historical.created_at,historical.created_at,
      NOT EXISTS(SELECT 1 FROM identity_login_devices WHERE account_id=historical.account_id));
    IF historical.independent THEN
      UPDATE identity_account_sessions SET device_id=device_key WHERE id=historical.id;
    ELSE
      UPDATE identity_sessions SET device_id=device_key WHERE id=historical.id;
    END IF;
  END LOOP;
END $$;
-- In addition to the partial unique index, require a primary at commit whenever
-- an account has devices. Switching uses a single account-locked transaction.
CREATE FUNCTION check_login_device_primary() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_id text;
BEGIN
  owner_id := COALESCE(NEW.account_id,OLD.account_id);
  IF EXISTS(SELECT 1 FROM identity_login_devices WHERE account_id=owner_id)
     AND NOT EXISTS(SELECT 1 FROM identity_login_devices WHERE account_id=owner_id AND is_primary) THEN
    RAISE EXCEPTION 'An account with devices requires one primary device';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER identity_login_devices_primary_required
  AFTER INSERT OR UPDATE OR DELETE ON identity_login_devices
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_login_device_primary();

-- Short leases survive multi-process deployments and expire after a crash.
CREATE TABLE identity_device_connections (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  device_id text NOT NULL REFERENCES identity_login_devices(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX identity_device_connections_live ON identity_device_connections(device_id,expires_at);
