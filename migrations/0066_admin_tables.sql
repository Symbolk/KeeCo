-- 0066: Admin management tables (P21 users/teams/quota/billing/audit).
--
-- teams: team CRUD with membership. quota_policies: tenant quota
-- configuration. billing_exchange_rates + billing_provider_bills: billing
-- reference data. login_events + audit_log: observability projections.

CREATE TABLE IF NOT EXISTS teams (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS team_members (
  team_id text NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  user_id text NOT NULL,
  role text NOT NULL DEFAULT 'member',
  added_by text NOT NULL DEFAULT '',
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, user_id)
);

CREATE TABLE IF NOT EXISTS quota_policies (
  tenant_id text NOT NULL,
  subject text NOT NULL,
  limit_count integer NOT NULL DEFAULT 0,
  window_ms integer NOT NULL DEFAULT 60000,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, subject)
);

CREATE TABLE IF NOT EXISTS billing_exchange_rates (
  base_currency text NOT NULL DEFAULT 'USD',
  quote_currency text NOT NULL DEFAULT 'CNY',
  rate numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (base_currency, quote_currency)
);

CREATE TABLE IF NOT EXISTS billing_provider_bills (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  provider text NOT NULL DEFAULT '',
  period_start date NOT NULL DEFAULT CURRENT_DATE,
  period_end date NOT NULL DEFAULT CURRENT_DATE,
  amount_cents bigint NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'CNY',
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS login_events (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  user_id text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  outcome text NOT NULL DEFAULT '',
  ip text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_events_tenant_idx ON login_events (tenant_id, created_at DESC);
