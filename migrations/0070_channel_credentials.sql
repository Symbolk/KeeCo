-- 0070: Channel credentials plane (P19 batch 34).
--
-- Provider integration secrets (feishu encrypt key / app identity) belong in
-- the database, not in YAML inventories (same rule as model providers and
-- grants). One row per (tenant, provider): the webhook ingress has no tenant
-- context before identity binding, so the decoder resolves the SINGLE
-- unambiguous row for a provider — zero rows is the honest "not configured"
-- state (channel_event_credentials → 503), more than one is ambiguous
-- (same 503, never a guessed pick).

CREATE TABLE IF NOT EXISTS channel_credentials (
  tenant_id text NOT NULL,
  provider text NOT NULL,
  app_id text NOT NULL DEFAULT '',
  bot_open_id text NOT NULL DEFAULT '',
  encrypt_key text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider)
);
