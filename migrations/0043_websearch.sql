-- Forward migration 0043: websearch providers/policies/audit/siem outbox.
-- Promoted verbatim by root (round 21, 2026-09-20 00:55) from
-- docs/verification/P21b-schema.sql; depends on 0005 (identity_tenants reuse).

-- Candidate only. Root assigns a forward migration number and database.schema.
-- Apply with the configured target search_path. Existing identity_tenants is reused.
-- Old public.websearch_acl_policies is never modified.
CREATE TABLE websearch_providers (
  kind text PRIMARY KEY CHECK (kind IN ('duckduckgo', 'serpapi')),
  endpoint text NOT NULL,
  enabled boolean NOT NULL DEFAULT true
);
INSERT INTO websearch_providers (kind,endpoint) VALUES
  ('duckduckgo','https://api.duckduckgo.com/'),
  ('serpapi','https://serpapi.com/search.json');
CREATE TABLE websearch_policies (
  tenant_id text PRIMARY KEY REFERENCES identity_tenants(id),
  policy jsonb NOT NULL CHECK (jsonb_typeof(policy)='object' AND policy->>'tenantId'=tenant_id),
  revision integer NOT NULL CHECK (revision>0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE websearch_audit (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  subject_kind text NOT NULL CHECK (subject_kind IN ('user','service')),
  subject_id text NOT NULL,
  action text NOT NULL,
  resource_id text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX websearch_audit_tenant_time ON websearch_audit(tenant_id,created_at);
CREATE TABLE websearch_siem_outbox (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX websearch_siem_due ON websearch_siem_outbox(next_attempt_at,id);
-- Migration mapping: preserve tenant_id and normalized ACL arrays from old
-- websearch_acl_policies; provider fields/rates/siem URL map without inventing
-- tenants. Credential ciphertext MUST be decrypted using the old configured
-- SecretsBox and re-sealed with tenant/provider/origin binding, not copied as a
-- new-format ref. Unknown provider/tenant, invalid rates/ACL/URLs and unavailable
-- secrets are explicit quarantine rows in the migration report. No auto apply.
