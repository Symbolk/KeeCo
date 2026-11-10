-- Monthly billing is separate from quota_policies' request-rate windows.
ALTER TABLE tenant_quotas DROP CONSTRAINT tenant_quotas_billing_cycle_day_check;
ALTER TABLE tenant_quotas ADD CHECK (billing_cycle_day BETWEEN 1 AND 31);
ALTER TABLE tenant_quotas
  ADD COLUMN monthly_cost_limit numeric(38,12) NOT NULL DEFAULT 0,
  ADD COLUMN member_monthly_cost_limit numeric(38,12) NOT NULL DEFAULT 0;
UPDATE tenant_quotas SET monthly_cost_limit=monthly_cost_limit_cents::numeric/100,
  member_monthly_cost_limit=member_monthly_cost_limit_cents::numeric/100;

-- Existing management endpoints write cents. Keep both representations in
-- sync without rounding an unchanged, imported decimal balance on unrelated
-- edits. Explicit decimal writes are authoritative; cents are a projection.
ALTER TABLE tenant_quotas ALTER COLUMN monthly_cost_limit DROP DEFAULT,
  ALTER COLUMN member_monthly_cost_limit DROP DEFAULT;
CREATE FUNCTION sync_tenant_quota_amounts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.monthly_cost_limit := COALESCE(NEW.monthly_cost_limit,NEW.monthly_cost_limit_cents::numeric/100);
    NEW.member_monthly_cost_limit := COALESCE(NEW.member_monthly_cost_limit,NEW.member_monthly_cost_limit_cents::numeric/100);
  ELSE
    IF NEW.monthly_cost_limit IS NOT DISTINCT FROM OLD.monthly_cost_limit
       AND NEW.monthly_cost_limit_cents IS DISTINCT FROM OLD.monthly_cost_limit_cents THEN
      NEW.monthly_cost_limit := NEW.monthly_cost_limit_cents::numeric/100;
    END IF;
    IF NEW.member_monthly_cost_limit IS NOT DISTINCT FROM OLD.member_monthly_cost_limit
       AND NEW.member_monthly_cost_limit_cents IS DISTINCT FROM OLD.member_monthly_cost_limit_cents THEN
      NEW.member_monthly_cost_limit := NEW.member_monthly_cost_limit_cents::numeric/100;
    END IF;
  END IF;
  NEW.monthly_cost_limit_cents := round(NEW.monthly_cost_limit*100);
  NEW.member_monthly_cost_limit_cents := round(NEW.member_monthly_cost_limit*100);
  RETURN NEW;
END;
$$;
CREATE TRIGGER tenant_quota_amounts BEFORE INSERT OR UPDATE ON tenant_quotas
FOR EACH ROW EXECUTE FUNCTION sync_tenant_quota_amounts();

ALTER TABLE teams
  ADD COLUMN monthly_token_limit bigint NOT NULL DEFAULT 0,
  ADD COLUMN monthly_cost_limit numeric(38,12) NOT NULL DEFAULT 0,
  ADD COLUMN member_monthly_token_limit bigint NOT NULL DEFAULT 0,
  ADD COLUMN member_monthly_cost_limit numeric(38,12) NOT NULL DEFAULT 0;

CREATE TABLE monthly_quota_policies (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  subject_type text NOT NULL CHECK (subject_type IN ('tenant','team','user')),
  subject_id text NOT NULL,
  token_limit bigint NOT NULL CHECK (token_limit>=0),
  cost_limit numeric(38,12) NOT NULL CHECK (cost_limit>=0),
  warning_thresholds integer[] NOT NULL,
  overage_policy text NOT NULL CHECK (overage_policy IN ('block','notify')),
  temporary_allowance_tokens bigint NOT NULL CHECK (temporary_allowance_tokens>=0),
  temporary_allowance_cost numeric(38,12) NOT NULL CHECK (temporary_allowance_cost>=0),
  status text NOT NULL CHECK (status IN ('active','disabled')),
  updated_by text REFERENCES identity_users(id),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (tenant_id,subject_type,subject_id)
);
CREATE TABLE billing_historical_subjects (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  source_schema text NOT NULL,
  source_subject_type text NOT NULL,
  source_subject_id text NOT NULL,
  UNIQUE(tenant_id,source_schema,source_subject_type,source_subject_id)
);
CREATE TABLE monthly_quotas (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  subject_type text NOT NULL CHECK (subject_type IN ('tenant','team','user','historical_user')),
  subject_id text NOT NULL,
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  token_limit bigint NOT NULL CHECK (token_limit>=0),
  cost_limit numeric(38,12) NOT NULL CHECK (cost_limit>=0),
  used_tokens bigint NOT NULL CHECK (used_tokens>=0),
  used_cost numeric(38,12) NOT NULL CHECK (used_cost>=0),
  reserved_tokens bigint NOT NULL DEFAULT 0 CHECK (reserved_tokens>=0),
  reserved_cost numeric(38,12) NOT NULL DEFAULT 0 CHECK (reserved_cost>=0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (tenant_id,subject_type,subject_id,month)
);
CREATE TABLE monthly_billing_migration_map (
  source_schema text NOT NULL,
  source_table text NOT NULL,
  source_id text NOT NULL,
  target_id text NOT NULL,
  PRIMARY KEY(source_schema,source_table,source_id)
);

CREATE TABLE monthly_quota_reservations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  user_id text NOT NULL REFERENCES identity_users(id),
  request_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('reserved','settled','released','uncertain')),
  currency text NOT NULL,
  exchange_rate numeric(38,12) NOT NULL CHECK (exchange_rate>0),
  estimated_tokens bigint NOT NULL CHECK (estimated_tokens>=0),
  estimated_cost numeric(38,12) NOT NULL CHECK (estimated_cost>=0),
  actual_tokens bigint,
  actual_cost numeric(38,12),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,request_id)
);
CREATE TABLE billing_currency_rates (
  base_currency text NOT NULL,
  quote_currency text NOT NULL,
  rate_date date NOT NULL,
  rate numeric(38,12) NOT NULL CHECK (rate>0),
  source text NOT NULL,
  PRIMARY KEY(base_currency,quote_currency,rate_date)
);
CREATE TABLE monthly_quota_reservation_subjects (
  reservation_id text NOT NULL REFERENCES monthly_quota_reservations(id),
  quota_id text NOT NULL REFERENCES monthly_quotas(id),
  PRIMARY KEY(reservation_id,quota_id)
);
