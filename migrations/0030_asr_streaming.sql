-- P15 batch 4: streaming ASR bridging, ported from the legacy migration
-- 0296_asr_streaming.sql. Per-tenant provider settings (credentials sealed at
-- rest by the application secrets box) and per-user recognition mode.
-- Platform rule: no cross-table foreign keys in the new system, so the legacy
-- REFERENCES tenants(id) ON DELETE CASCADE clauses are intentionally dropped;
-- CHECK constraints and the updated_at index are preserved.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE TABLE IF NOT EXISTS asr_settings (
    tenant_id text PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT false,
    provider text NOT NULL DEFAULT '',
    -- Sensitive values (apiKey) are AES-GCM ciphertext from the secrets box.
    provider_config jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT asr_settings_provider_check
        CHECK (provider IN ('', 'xfyun_rtasr', 'aliyun_dashscope', 'openai_compatible'))
);

CREATE TABLE IF NOT EXISTS asr_user_preferences (
    tenant_id text NOT NULL,
    user_id text NOT NULL,
    mode text NOT NULL DEFAULT 'browser',
    provider text NOT NULL DEFAULT '',
    -- Sensitive values (apiKey) are AES-GCM ciphertext from the secrets box,
    -- sealed the same way as asr_settings.provider_config.
    provider_config jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, user_id),
    CONSTRAINT asr_user_preferences_mode_check
        CHECK (mode IN ('browser', 'stream')),
    CONSTRAINT asr_user_preferences_provider_check
        CHECK (provider IN ('', 'xfyun_rtasr', 'aliyun_dashscope', 'openai_compatible'))
);

CREATE INDEX IF NOT EXISTS asr_settings_updated_at_idx ON asr_settings (updated_at DESC);

COMMIT;
