-- P09 batch 2: gateway API keys for machine-to-machine model access.
-- Mirrors the legacy gateway_api_keys essentials (token hash with version
-- prefix, preview, scopes jsonb, expiry/last-used/revocation) so P22 maps
-- rows 1:1. Plaintext tokens are never stored: hash = 'v2:' ||
-- base64url(sha256(token)), looked up directly (high-entropy random tokens
-- need no salt); the plaintext is returned exactly once at create/rotate.
CREATE TABLE gateway_api_keys (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  user_id text,
  name text NOT NULL,
  token_preview text NOT NULL,
  token_hash text NOT NULL,
  scopes jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active',
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX gateway_api_keys_hash_idx ON gateway_api_keys (token_hash);
CREATE INDEX gateway_api_keys_tenant_idx ON gateway_api_keys (tenant_id, created_at, id);
