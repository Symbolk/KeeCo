-- 0059: Enterprise authentication settings (P21 enterprise-auth).
--
-- Per-tenant SSO provider configuration (SAML/OIDC/LDAP/WeCom/Feishu/DingTalk)
-- and per-host platform OAuth (Feishu). Client secrets and tokens are sealed
-- with the platform SecretsBox (AES-256-GCM); only previews are ever served.
-- The test/sync/certificate operations are live network actions and answer
-- honestly until the corresponding provider adapters are composed.

CREATE TABLE enterprise_auth_settings (
  tenant_id text NOT NULL,
  provider text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  corp_id text NOT NULL DEFAULT '',
  client_id text NOT NULL DEFAULT '',
  client_secret_sealed text,               -- SecretsBox ciphertext; null = unset
  redirect_uri text NOT NULL DEFAULT '',
  scope text NOT NULL DEFAULT '',
  auth_url text NOT NULL DEFAULT '',
  token_url text NOT NULL DEFAULT '',
  user_info_url text NOT NULL DEFAULT '',
  extra_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider),
  CHECK (provider IN ('saml', 'oidc', 'ldap', 'wecom', 'feishu', 'dingtalk'))
);

CREATE TABLE platform_oauth_settings (
  host_id text NOT NULL,
  provider text NOT NULL DEFAULT 'feishu',
  enabled boolean NOT NULL DEFAULT false,
  client_id text NOT NULL DEFAULT '',
  client_secret_sealed text,
  event_verification_token_sealed text,
  event_encrypt_key_sealed text,
  messaging_enabled boolean NOT NULL DEFAULT false,
  redirect_uri text NOT NULL DEFAULT '',
  scope text NOT NULL DEFAULT '',
  auth_url text NOT NULL DEFAULT '',
  token_url text NOT NULL DEFAULT '',
  user_info_url text NOT NULL DEFAULT '',
  extra_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (host_id, provider),
  CHECK (provider IN ('feishu', 'dingtalk', 'wecom'))
);
