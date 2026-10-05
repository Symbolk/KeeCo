-- Space membership is not the lifetime of a person's login authority.
ALTER TABLE identity_accounts ADD COLUMN authentication_mode text NOT NULL DEFAULT 'legacy'
  CHECK (authentication_mode IN ('legacy','account'));
CREATE TABLE identity_account_credentials (
  account_id text PRIMARY KEY REFERENCES identity_accounts(id),
  email text NOT NULL UNIQUE CHECK (email=lower(btrim(email)) AND email<>''),
  display_name text NOT NULL,
  password_hash text NOT NULL,
  version bigint NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE identity_account_sessions (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES identity_account_credentials(account_id),
  credential_version bigint NOT NULL,
  token_hash text NOT NULL UNIQUE,
  remember_me boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  ip text,
  user_agent text
);
CREATE INDEX identity_account_sessions_account ON identity_account_sessions(account_id);
-- Existing accounts are promoted only after proving their personal password;
-- no identity/email merge and no unverified copy of organization credentials.
