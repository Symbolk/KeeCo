ALTER TABLE connection_auth_attempts ADD COLUMN secret_revision BIGINT NOT NULL DEFAULT 0;
