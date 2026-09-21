-- Legacy usage ledger preservation (docs/migration/data-mapping.md 计量行:
-- "权威记录原样保留；金额 decimal 精度不变"). The legacy model_usage_events
-- carries ~30 fields the foundation usage_events table never needed; this
-- migration adds them verbatim under legacy_* so the historical ledger is
-- preserved losslessly while the native columns keep the read model working.
-- Native-column derivations used by the import (documented, verifiable from
-- the preserved legacy_* columns):
--   tenant_id        <- 'local' (keeco tenant; original value in legacy_tenant_id)
--   subject_user_id  <- identity user id via identity_migration_map
--   status           <- 'succeeded' when legacy status_code is 2xx, else 'failed'
--   error_code       <- legacy error_reason verbatim
--   cost_micros      <- legacy cost_cents * 10000 (integer cents, exact)
--   currency         <- legacy cost_currency verbatim
--   model_id         <- legacy model_id verbatim ('vendor/model' identifier)
--   protocol         <- protocol of the model's current keeco route (real
--                       migrated catalog data); 'legacy' when no route exists.

ALTER TABLE usage_events
  ADD COLUMN legacy_tenant_id text,
  ADD COLUMN legacy_user_id text,
  ADD COLUMN legacy_instance_id text,
  ADD COLUMN legacy_team_id text,
  ADD COLUMN legacy_status_code integer,
  ADD COLUMN legacy_error_reason text,
  ADD COLUMN legacy_cost_cents bigint,
  ADD COLUMN legacy_cost numeric(14,12),
  ADD COLUMN legacy_application_id text,
  ADD COLUMN legacy_app_kind text,
  ADD COLUMN legacy_provider text,
  ADD COLUMN legacy_platform_model text,
  ADD COLUMN legacy_upstream_model text,
  ADD COLUMN legacy_operation text,
  ADD COLUMN legacy_streaming boolean,
  ADD COLUMN legacy_cached_tokens integer,
  ADD COLUMN legacy_latency_ms integer,
  ADD COLUMN legacy_idempotency_key text,
  ADD COLUMN legacy_event_status text,
  ADD COLUMN legacy_has_usage boolean,
  ADD COLUMN legacy_attribution_agent_key text,
  ADD COLUMN legacy_implicit_cache_hit_tokens integer,
  ADD COLUMN legacy_explicit_cache_read_tokens integer,
  ADD COLUMN legacy_explicit_cache_create_5m_tokens integer,
  ADD COLUMN legacy_explicit_cache_create_1h_tokens integer,
  ADD COLUMN legacy_client_id text,
  ADD COLUMN legacy_client_kind text,
  ADD COLUMN legacy_client_label text,
  ADD COLUMN legacy_agent_id text,
  ADD COLUMN legacy_agent_name text,
  ADD COLUMN legacy_model_name text,
  ADD COLUMN legacy_client_app text,
  ADD COLUMN legacy_client_version text,
  ADD COLUMN legacy_client_detection text,
  ADD COLUMN legacy_cache_creation_tokens integer,
  ADD COLUMN legacy_reasoning_tokens integer,
  ADD COLUMN legacy_output_image_tokens integer,
  ADD COLUMN legacy_billing_status text,
  ADD COLUMN legacy_billing_error_code text,
  ADD COLUMN legacy_provider_key text,
  ADD COLUMN legacy_caller_type text,
  ADD COLUMN legacy_quota_exempt boolean,
  ADD COLUMN legacy_metered_usage jsonb;
