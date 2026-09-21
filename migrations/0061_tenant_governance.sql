-- 0061: Tenant governance, quota, and lifecycle management (P21 center).
--
-- Extends identity_tenants (0032) with the governance fields (plan, region,
-- language, retention, model group, SSO policy) and creates the per-tenant
-- quota table. Both are managed through the center/v1/tenants surface.

ALTER TABLE identity_tenants
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended')),
  ADD COLUMN IF NOT EXISTS tenant_identifier text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS enterprise_domain text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS manager_emails jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS region text NOT NULL DEFAULT 'cn-north',
  ADD COLUMN IF NOT EXISTS default_language text NOT NULL DEFAULT 'zh-CN',
  ADD COLUMN IF NOT EXISTS data_retention_days integer NOT NULL DEFAULT 365,
  ADD COLUMN IF NOT EXISTS model_group text NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS agent_visibility text NOT NULL DEFAULT 'tenant',
  ADD COLUMN IF NOT EXISTS connector_scope text NOT NULL DEFAULT 'tenant',
  ADD COLUMN IF NOT EXISTS sso_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS api_key_policy text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS audit_retention_days integer NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS sensitive_config_lock boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS workspace_limit integer NOT NULL DEFAULT 10;

CREATE TABLE IF NOT EXISTS tenant_quotas (
  tenant_id text PRIMARY KEY REFERENCES identity_tenants (id),
  max_users integer NOT NULL DEFAULT 50,
  max_instances integer NOT NULL DEFAULT 10,
  max_running_instances integer NOT NULL DEFAULT 5,
  billing_cycle_day integer NOT NULL DEFAULT 1
    CHECK (billing_cycle_day BETWEEN 1 AND 28),
  monthly_token_limit bigint NOT NULL DEFAULT 100000000,
  monthly_cost_limit_cents bigint NOT NULL DEFAULT 1000000,
  member_monthly_token_limit bigint NOT NULL DEFAULT 0,
  member_monthly_cost_limit_cents bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
