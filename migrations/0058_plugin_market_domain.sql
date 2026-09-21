-- 0058: Plugin Market domain tables (P21 plugin-market one-shot port).
--
-- Ports the legacy pluginmarket persistence into the keeco schema. Five
-- groups: the harness offer catalog (offers + immutable revisions carrying
-- the full PluginOfferRevision document), subject policy revisions, resolved
-- selections + subject bindings (generation CAS), the enterprise catalog of
-- display documents (per source namespace + package key), and per-scope
-- plugin configurations (controlVersion CAS). The install-pipeline tables
-- (operations/events/leases/remote) join in the same module's later
-- migration once their legacy shapes are ported; nothing here is written by
-- any other module.

-- Harness offers and their immutable revisions.
CREATE TABLE plugin_market_offers (
  tenant_id text NOT NULL,
  offer_id text NOT NULL,
  source text NOT NULL,
  contract text NOT NULL,
  assembly_class text NOT NULL,
  display jsonb NOT NULL,
  latest_revision_id text NOT NULL,
  latest_digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, offer_id)
);

CREATE TABLE plugin_market_offer_revisions (
  tenant_id text NOT NULL,
  offer_id text NOT NULL,
  revision_id text NOT NULL,
  digest text NOT NULL,
  document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, offer_id, revision_id)
);

-- Subject policy revisions (agent/workflow slot policies).
CREATE TABLE plugin_market_policies (
  tenant_id text NOT NULL,
  subject_kind text NOT NULL,
  subject_id text NOT NULL,
  policy_id text NOT NULL,
  revision_id text NOT NULL,
  digest text NOT NULL,
  document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, subject_kind, subject_id, policy_id, revision_id)
);

-- Resolved selections (immutable) and the subject binding (latest, CAS).
CREATE TABLE plugin_market_selections (
  tenant_id text NOT NULL,
  subject_kind text NOT NULL,
  subject_id text NOT NULL,
  selection_id text NOT NULL,
  revision_id text NOT NULL,
  digest text NOT NULL,
  document jsonb NOT NULL,
  source_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, subject_kind, subject_id, selection_id, revision_id)
);

CREATE TABLE plugin_market_subject_bindings (
  tenant_id text NOT NULL,
  subject_kind text NOT NULL,
  subject_id text NOT NULL,
  selection_id text NOT NULL,
  revision_id text NOT NULL,
  digest text NOT NULL,
  generation bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, subject_kind, subject_id)
);

-- Enterprise catalog: one display document per (tenant, source namespace,
-- package key); the exact-lookup key mirrors the legacy multi-source rule.
CREATE TABLE plugin_market_catalog_entries (
  tenant_id text NOT NULL,
  source_namespace text NOT NULL,
  package_key text NOT NULL,
  release_id text NOT NULL,
  release_digest text NOT NULL,
  version text NOT NULL,
  display jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, source_namespace, package_key)
);
CREATE INDEX plugin_market_catalog_listing_idx
  ON plugin_market_catalog_entries (tenant_id, created_at, source_namespace, package_key);

-- Plugin configurations per scope target (tenant or user) with the legacy
-- controlVersion CAS fence.
CREATE TABLE plugin_market_configurations (
  tenant_id text NOT NULL,
  scope_kind text NOT NULL,
  scope_id text NOT NULL,
  installation_handle text NOT NULL DEFAULT '',
  package_key text NOT NULL DEFAULT '',
  plugin_key text NOT NULL,
  values jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'active',
  control_version bigint NOT NULL DEFAULT 1,
  configuration_digest text NOT NULL DEFAULT '',
  configured_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  idempotency_key text NOT NULL DEFAULT '',
  updated_by text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, scope_kind, scope_id, installation_handle, plugin_key)
);

-- Release intake (idempotent per tenant + key) and the admitted releases.
CREATE TABLE plugin_market_imports (
  tenant_id text NOT NULL,
  idempotency_key text NOT NULL,
  request_id text NOT NULL,
  release_digest text NOT NULL,
  decision text NOT NULL,
  requester text NOT NULL,
  release_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, idempotency_key)
);

CREATE TABLE plugin_market_releases (
  tenant_id text NOT NULL,
  source_namespace text NOT NULL,
  package_key text NOT NULL,
  release_id text NOT NULL,
  release_digest text NOT NULL,
  release_json jsonb NOT NULL,
  admitted_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, source_namespace, package_key, release_id)
);

-- Immutable install plans (preview output; consumed by the future queue).
CREATE TABLE plugin_market_install_plans (
  tenant_id text NOT NULL,
  plan_ref text NOT NULL,
  plan_digest text NOT NULL,
  release_digest text NOT NULL,
  source_namespace text NOT NULL,
  package_key text NOT NULL,
  expires_at timestamptz NOT NULL,
  dependency_locks jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, plan_ref)
);

-- Remote deployment bookkeeping (bindings appear with the runtime plane).
CREATE TABLE plugin_market_remote_deployments (
  tenant_id text NOT NULL,
  operation_handle text NOT NULL,
  binding_handle text NOT NULL,
  release_digest text NOT NULL,
  previous_release_digest text,
  protocol text NOT NULL,
  endpoint text NOT NULL DEFAULT '',
  observed_state text NOT NULL,
  health text NOT NULL,
  fence bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, operation_handle)
);
