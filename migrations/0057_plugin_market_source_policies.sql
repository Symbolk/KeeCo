-- 0057: Plugin Market source policies (P21/plugin-market slice 1).
--
-- Port of the legacy pluginmarket `plugin_source_policies` table (old repo
-- repository/postgres/source_policy.go): one per-tenant enable policy per
-- registered market source, monotonic revision as the CAS fence. The source
-- REGISTRY itself is composed in code (legacy: in-process source adapters;
-- v1 registers the default "community" source) — this table only persists
-- tenant overrides. Same table name as the legacy system; KeeCo's schema
-- isolation keeps it apart from the old public tables in a shared database.

CREATE TABLE plugin_source_policies (
  tenant_id text NOT NULL,
  source_id text NOT NULL,
  enabled boolean NOT NULL,
  revision bigint NOT NULL CHECK (revision >= 1),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, source_id)
);
