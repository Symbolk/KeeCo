-- Additive device-flow requests. No historical identity, quota or usage rewrites.
CREATE TABLE identity_device_authorization_requests (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  user_code_hash text NOT NULL UNIQUE,
  device_secret_hash text NOT NULL UNIQUE,
  device_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  approved_account_id text REFERENCES identity_accounts(id) ON DELETE CASCADE,
  invitation_id text REFERENCES identity_pairing_invitations(id) ON DELETE CASCADE,
  canceled_at timestamptz
);
CREATE INDEX identity_device_authorization_expiry ON identity_device_authorization_requests(expires_at);
