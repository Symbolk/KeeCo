-- Account-connection identity is attested at consume time. No historical backfill.
ALTER TABLE identity_outbound_target_credentials ADD COLUMN account_link_id TEXT;
ALTER TABLE identity_outbound_target_credentials ADD COLUMN account_id TEXT;
ALTER TABLE identity_outbound_target_credentials ADD COLUMN device_id TEXT;
