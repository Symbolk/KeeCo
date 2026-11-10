-- Keep revocation intent and the provider receipt durable while credentials are
-- retained for remote revocation. No credential material belongs in these columns.
ALTER TABLE connections ADD COLUMN revoke_lease_owner text;
ALTER TABLE connections ADD COLUMN revoke_lease_until timestamptz;
ALTER TABLE connections ADD COLUMN revoke_retry_at timestamptz;
ALTER TABLE connections ADD COLUMN revoke_completed_at timestamptz;
CREATE INDEX connections_revoke_pending ON connections (revoke_retry_at)
  WHERE status = 'revoke_pending';
