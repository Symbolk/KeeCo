-- Additive credential boundary. Existing accounts, sessions and billing facts
-- retain their identifiers and contents; historical sessions remain use-only.
CREATE TABLE identity_management_sessions (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  account_id text NOT NULL REFERENCES identity_accounts(id),
  source_session_id text NOT NULL REFERENCES identity_account_sessions(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES identity_users(id),
  tenant_id text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  credential_version bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX identity_management_sessions_source ON identity_management_sessions(source_session_id);
