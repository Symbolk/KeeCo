-- S2 identity: users and revocable sessions for the existing frontend's
-- session-cookie contract. Single-tenant profile: tenant_id carries the
-- configured runtime scope until multi-tenant authorization arrives.
-- Legacy sessions are NOT migrated (data-mapping: re-issued by the new
-- system); passwords keep the PBKDF2-SHA256 record format so migrated hashes
-- verify as-is, while peppered-SHA256 verifiers are dropped to forced reset.
CREATE TABLE identity_users (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  email text NOT NULL,
  display_name text NOT NULL,
  status text NOT NULL,
  roles jsonb NOT NULL,
  password_hash text NOT NULL,
  password_change_required boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT identity_users_email UNIQUE (tenant_id, email)
);
CREATE INDEX identity_users_tenant_idx ON identity_users (tenant_id, created_at);

CREATE TABLE identity_sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES identity_users (id),
  tenant_id text NOT NULL,
  token_hash text NOT NULL,
  remember_me boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  ip text,
  user_agent text,
  CONSTRAINT identity_sessions_token UNIQUE (token_hash)
);
CREATE INDEX identity_sessions_user_idx ON identity_sessions (user_id);
CREATE INDEX identity_sessions_live_expiry_idx ON identity_sessions (expires_at)
  WHERE revoked_at IS NULL;
