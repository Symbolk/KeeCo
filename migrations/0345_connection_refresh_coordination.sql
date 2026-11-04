-- Durable refresh ownership and retry cooldown. Credential publication is atomic
-- with the connection revision; these columns contain no credential material.
ALTER TABLE connections ADD COLUMN refresh_lease_owner text;
ALTER TABLE connections ADD COLUMN refresh_lease_until timestamptz;
ALTER TABLE connections ADD COLUMN refresh_retry_at timestamptz;
