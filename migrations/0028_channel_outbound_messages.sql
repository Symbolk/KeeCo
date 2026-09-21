-- P15 batch 2: channel outbound outbox (legacy 0252 + 0253 provider
-- extension merged). One durable row per provider reply; the delivery key
-- makes enqueue idempotent so event redelivery and execution replays can
-- never duplicate a user-visible reply. Platform stance (see 0026/0027): no
-- FK into tenants/identity tables. The legacy 0252 index on
-- platform_enterprise_oauth belongs to the identity surface and is NOT
-- recreated here (P01 channel-binding gap, see verification P15 batch 1 §5).
CREATE TABLE channel_outbound_messages (
  id text PRIMARY KEY,
  tenant_id text NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 128),
  collaboration_id text NOT NULL,
  run_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('feishu', 'wecom', 'dingtalk', 'wechat', 'telegram')),
  account_id text NOT NULL CHECK (length(account_id) BETWEEN 1 AND 256),
  provider_conversation text NOT NULL CHECK (length(provider_conversation) BETWEEN 1 AND 256),
  kind text NOT NULL CHECK (kind IN ('status_notice', 'final_reply', 'failure_notice')),
  payload_ciphertext text NOT NULL,
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[a-f0-9]{64}$'),
  delivery_key text NOT NULL CHECK (length(delivery_key) = 48),
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'delivering', 'sent', 'dead')),
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at timestamptz NOT NULL,
  last_failure_code text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  sent_at timestamptz,
  CHECK (updated_at >= created_at),
  CHECK (state <> 'sent' OR sent_at IS NOT NULL),
  UNIQUE (delivery_key)
);

CREATE INDEX channel_outbound_messages_due_idx
  ON channel_outbound_messages (state, next_attempt_at)
  WHERE state IN ('pending', 'delivering');

CREATE INDEX channel_outbound_messages_tenant_idx
  ON channel_outbound_messages (tenant_id, created_at DESC);
