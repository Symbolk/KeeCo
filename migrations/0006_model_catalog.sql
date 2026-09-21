-- P03 model catalog: providers, catalog entries, routes, grants, protocol-check
-- evidence and runtime default-model preferences, all database-owned (no YAML
-- model lists). Table/column names intentionally mirror the legacy modelhub
-- tables (models / model_providers / model_routes) so P22 maps rows 1:1; they
-- live in the keeco schema and never touch the co-tenant's public tables.
-- provider.credential_ref stores the SEALED api key in the legacy
-- AES-256-GCM base64(nonce||ct||tag) format; plaintext never enters this schema.
-- Pricing columns collapse into one jsonb the DTO mapper spreads back into the
-- legacy per-field shape (mapping recorded for P22).
CREATE TABLE model_providers (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  provider_key text NOT NULL,
  name text NOT NULL,
  base_url text NOT NULL,
  credential_ref text NOT NULL,
  rpm_limit integer,
  tpm_limit integer,
  status text NOT NULL,
  owner_user_id text,
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX model_providers_active_key_idx
  ON model_providers (tenant_id, provider_key, COALESCE(owner_user_id, '')) WHERE NOT deleted;
CREATE INDEX model_providers_tenant_idx ON model_providers (tenant_id, created_at, id);

CREATE TABLE models (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  provider_id text NOT NULL,
  owner_user_id text,
  model_id text NOT NULL,
  legacy_model_ids text[] NOT NULL DEFAULT '{}',
  upstream_model_id text NOT NULL,
  upstream_model_name text,
  base_model_name text,
  display_name text NOT NULL,
  model_vendor text,
  model_types text[] NOT NULL DEFAULT '{}',
  model_features text[] NOT NULL DEFAULT '{}',
  protocol_capabilities jsonb,
  web_search_enabled boolean NOT NULL DEFAULT false,
  context_length bigint,
  max_output_tokens integer,
  model_source text,
  pricing jsonb,
  status text NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX models_active_tenant_model_idx
  ON models (tenant_id, model_id, COALESCE(owner_user_id, '')) WHERE NOT deleted;
CREATE INDEX models_legacy_ids_idx ON models USING gin (legacy_model_ids);

CREATE TABLE model_routes (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  model_catalog_id text NOT NULL,
  provider_id text NOT NULL,
  upstream_model_id text NOT NULL,
  priority integer NOT NULL DEFAULT 100,
  weight integer NOT NULL DEFAULT 100,
  compliance_tags text[] NOT NULL DEFAULT '{}',
  protocol_capabilities jsonb,
  protocol text NOT NULL DEFAULT 'openai.chat',
  status text NOT NULL DEFAULT 'enabled',
  route_kind text NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX model_routes_single_default_idx
  ON model_routes (tenant_id, model_catalog_id) WHERE route_kind = 'catalog_default' AND NOT deleted;
CREATE INDEX model_routes_model_idx ON model_routes (tenant_id, model_catalog_id);

CREATE TABLE model_grants (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  model_catalog_id text NOT NULL,
  scope text NOT NULL,
  subject_id text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX model_grants_active_idx
  ON model_grants (tenant_id, model_catalog_id, scope, subject_id) WHERE NOT deleted;

CREATE TABLE provider_protocol_checks (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  provider_id text NOT NULL,
  actor_user_id text,
  protocol text NOT NULL,
  status text NOT NULL,
  endpoint_path text NOT NULL,
  endpoint_exists boolean,
  status_code integer,
  latency_ms integer,
  upstream_request_id text,
  failure_kind text,
  created_at timestamptz NOT NULL
);
CREATE INDEX provider_protocol_checks_idx
  ON provider_protocol_checks (tenant_id, provider_id, created_at DESC);

CREATE TABLE model_preferences (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  model_scope text NOT NULL,
  default_model_id text NOT NULL,
  default_model_name text,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, user_id, model_scope)
);
