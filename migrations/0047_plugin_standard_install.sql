-- Forward migration 0047: Agent Plugins standard install companion.
-- Promoted verbatim by root (round 21, 2026-09-20 00:55) from
-- docs/verification/P25d-install-schema.sql; depends on 0012.

-- Candidate companion migration; root assigns production sequence. Requires 0012.
-- All writes share the existing package/installation transaction. No executable source bytes here.
CREATE UNIQUE INDEX plugin_packages_id_tenant ON plugin_packages (id, tenant_id);
CREATE UNIQUE INDEX plugin_installations_id_tenant ON plugin_installations (id, tenant_id);
CREATE TABLE plugin_standard_tenants (tenant_id text PRIMARY KEY);
CREATE TABLE plugin_standard_revisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  record jsonb NOT NULL CHECK (jsonb_typeof(record) = 'object'),
  CHECK (record->>'packageId' = id AND record->>'tenantId' = tenant_id),
  FOREIGN KEY (id, tenant_id) REFERENCES plugin_packages(id, tenant_id)
);
CREATE TABLE plugin_standard_imports (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  record jsonb NOT NULL CHECK (jsonb_typeof(record) = 'object'),
  CHECK (record->>'id' = id AND record->>'tenantId' = tenant_id)
);
CREATE UNIQUE INDEX plugin_standard_import_key ON plugin_standard_imports (tenant_id, (record->>'idempotencyKey'));
CREATE TABLE plugin_standard_controls (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  record jsonb NOT NULL CHECK (jsonb_typeof(record) = 'object'),
  CHECK (record->>'installationId' = id AND record->>'tenantId' = tenant_id),
  FOREIGN KEY (id, tenant_id) REFERENCES plugin_installations(id, tenant_id)
);
CREATE TABLE plugin_standard_audits (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  record jsonb NOT NULL CHECK (jsonb_typeof(record) = 'object'),
  CHECK (record->>'id' = id AND record->>'tenantId' = tenant_id)
);
CREATE INDEX plugin_standard_revision_tenant ON plugin_standard_revisions (tenant_id);
CREATE INDEX plugin_standard_control_tenant ON plugin_standard_controls (tenant_id);
CREATE INDEX plugin_standard_audit_tenant ON plugin_standard_audits (tenant_id);

CREATE UNIQUE INDEX plugin_standard_revision_identity ON plugin_standard_revisions (tenant_id, (record->>'packageKey'), (record->>'digest'));
CREATE UNIQUE INDEX plugin_standard_revision_sequence ON plugin_standard_revisions (tenant_id, (record->>'packageKey'), ((record->>'sequence')::bigint));
