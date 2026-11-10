-- 0065: Long-tail endpoint tables (P21).
--
-- agent_center_grants: AaaS grant catalog (available grants + tenant grants).
-- protocol_route_graph: model routing graph configuration per tenant.
-- org_import_runs: org structure import tracking (preview/apply).

CREATE TABLE IF NOT EXISTS agent_center_grants (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  grant_key text NOT NULL DEFAULT '',
  display_name text NOT NULL DEFAULT '',
  provider text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, grant_key)
);

CREATE TABLE IF NOT EXISTS protocol_route_graphs (
  tenant_id text PRIMARY KEY,
  graph jsonb NOT NULL DEFAULT '{"nodes":[],"edges":[]}'::jsonb,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS org_import_runs (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  mode text NOT NULL DEFAULT 'preview' CHECK (mode IN ('preview', 'apply')),
  source text NOT NULL DEFAULT 'excel',
  status text NOT NULL DEFAULT 'pending',
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
