-- Request traces: the 追踪板块 hot plane. Full payload rows stay here for
-- traces.hotRetentionDays; the archiver then moves them to S3-compatible
-- object storage (RustFS / OSS) as gzipped JSON and records a
-- trace_archive_ledger row so list/detail keep working across the tier
-- boundary. Column shape mirrors the legacy gateway_request_traces table so
-- cold-archive rows round-trip verbatim.

CREATE TABLE request_traces (
  request_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  team_id text,
  instance_id text,
  model_catalog_id text,
  provider_id text,
  application_id text,
  app_kind text NOT NULL DEFAULT 'gateway',
  operation text NOT NULL DEFAULT 'chat.completions',
  streaming boolean NOT NULL DEFAULT false,
  provider text,
  platform_model text,
  upstream_model text,
  model_name text,
  status text NOT NULL DEFAULT 'started',
  stage text NOT NULL DEFAULT 'request_received',
  status_code integer NOT NULL DEFAULT 0,
  error_reason text,
  error_message text,
  request_snapshot jsonb NOT NULL DEFAULT '{}',
  response_snapshot jsonb NOT NULL DEFAULT '{}',
  stage_events jsonb NOT NULL DEFAULT '[]',
  spans jsonb NOT NULL DEFAULT '[]',
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  total_tokens integer NOT NULL DEFAULT 0,
  cached_tokens integer NOT NULL DEFAULT 0,
  implicit_cache_hit_tokens integer NOT NULL DEFAULT 0,
  explicit_cache_read_tokens integer NOT NULL DEFAULT 0,
  explicit_cache_create_5m_tokens integer NOT NULL DEFAULT 0,
  explicit_cache_create_1h_tokens integer NOT NULL DEFAULT 0,
  cost_cents integer NOT NULL DEFAULT 0,
  cost_currency text NOT NULL DEFAULT 'CNY',
  latency_ms integer NOT NULL DEFAULT 0,
  first_chunk_latency_ms integer NOT NULL DEFAULT 0,
  trace_id text,
  caller_type text NOT NULL DEFAULT 'unknown',
  agent_id text,
  agent_name text NOT NULL DEFAULT '',
  caller_name text,
  caller_runtime text,
  client_id text,
  client_kind text NOT NULL DEFAULT '',
  client_label text NOT NULL DEFAULT '',
  client_app text NOT NULL DEFAULT '',
  client_version text,
  client_detection text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX request_traces_tenant_created_idx ON request_traces (tenant_id, created_at DESC);
CREATE INDEX request_traces_tenant_status_idx ON request_traces (tenant_id, status, created_at DESC);

-- Archive ledger: one row per archived trace. The hot row's metadata is
-- copied here BEFORE deletion so list/statistics keep covering archived
-- traces; the payload lives in object storage at archive_key. source
-- 'hot' = archived by the rolling archiver; 'legacy' = archived straight
-- from the legacy public.gateway_request_traces table (never hot in keeco).
CREATE TABLE trace_archive_ledger (
  tenant_id text NOT NULL,
  request_id text NOT NULL,
  archive_key text NOT NULL,
  sha256 text NOT NULL,
  bytes integer NOT NULL,
  source text NOT NULL DEFAULT 'hot',
  user_id text NOT NULL,
  user_display_name text,
  model_catalog_id text,
  status text NOT NULL,
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  total_tokens integer NOT NULL DEFAULT 0,
  cost_cents integer NOT NULL DEFAULT 0,
  cost_currency text NOT NULL DEFAULT 'CNY',
  latency_ms integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, request_id)
);
CREATE INDEX trace_archive_ledger_created_idx ON trace_archive_ledger (tenant_id, created_at DESC);
