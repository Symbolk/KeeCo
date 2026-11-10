-- Forward migration 0049: installed-MCP owner tenants/approvals/bindings.
-- Promoted verbatim by root (round 21, 2026-09-20 00:55) from
-- docs/verification/P25d-mcp-installed-schema.sql; depends on 0012/0014/0047/0048.

-- Candidate only (P25d installed-MCP owner). Root assigns the migration number and applies it
-- on the application's configured search_path; a candidate file on disk is not an applied migration.
-- Depends on nothing outside this file; the runtime intent facts live in P25d-mcp-schema.sql
-- (mcp_intents) and the platform rows in 0012 + P25d-install-schema.sql.
--
-- Facts are stored as one jsonb document per row (PgInstalledMcpStore rewrites whole rows under
-- the per-tenant lock); the CHECKs make identity/tenant/state presence and types a database
-- guarantee, not a hope: a missing key evaluates to NULL and `IS TRUE` refuses it.
CREATE TABLE mcp_installed_tenants (tenant_id text PRIMARY KEY);

CREATE TABLE mcp_installed_approvals (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES mcp_installed_tenants(tenant_id),
  facts jsonb NOT NULL,
  CONSTRAINT mcp_installed_approval_identity CHECK (
    (jsonb_typeof(facts) = 'object' AND facts->>'id' = id AND facts->>'tenantId' = tenant_id) IS TRUE
  ),
  CONSTRAINT mcp_installed_approval_required CHECK (
    (facts ?& ARRAY['id','tenantId','revision','principal','installationId','componentId','packageDigest',
      'configDigest','artifactId','artifactDigest','artifactBytes','url','addresses','allowPrivateNetwork',
      'profile','tools','sealedHeaders','status','createdAt','updatedAt']) IS TRUE
  ),
  CONSTRAINT mcp_installed_approval_types CHECK (
    (jsonb_typeof(facts->'revision') = 'number' AND (facts->>'revision')::integer >= 1 AND
     jsonb_typeof(facts->'principal') = 'object' AND
     facts->'principal'->>'tenantId' = tenant_id AND
     jsonb_typeof(facts->'principal'->'workspaceId') = 'string' AND
     jsonb_typeof(facts->'principal'->'subjectId') = 'string' AND
     facts->'principal'->>'subjectKind' IN ('user','service') AND
     jsonb_typeof(facts->'addresses') = 'array' AND jsonb_typeof(facts->'tools') = 'array' AND
     jsonb_typeof(facts->'allowPrivateNetwork') = 'boolean' AND
     jsonb_typeof(facts->'artifactBytes') = 'number' AND
     jsonb_typeof(facts->'sealedHeaders') = 'string' AND
     facts->>'profile' IN ('2026-07-28','2025-11-25')) IS TRUE
  ),
  -- A revoked approval never keeps sealed material; an approved one always has some.
  CONSTRAINT mcp_installed_approval_status CHECK (
    ((facts->>'status' = 'approved' AND length(facts->>'sealedHeaders') > 0) OR
     (facts->>'status' = 'revoked' AND facts->>'sealedHeaders' = '')) IS TRUE
  )
);
CREATE INDEX mcp_installed_approvals_tenant ON mcp_installed_approvals (tenant_id);

CREATE TABLE mcp_installed_bindings (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES mcp_installed_tenants(tenant_id),
  facts jsonb NOT NULL,
  CONSTRAINT mcp_installed_binding_identity CHECK (
    (jsonb_typeof(facts) = 'object' AND facts->>'id' = id AND facts->>'tenantId' = tenant_id) IS TRUE
  ),
  CONSTRAINT mcp_installed_binding_required CHECK (
    (facts ?& ARRAY['id','tenantId','acquisitionKey','fingerprint','context','ownerId','packageKey',
      'approvalId','approvalRevision','state','tools','failure','createdAt','updatedAt']) IS TRUE
  ),
  CONSTRAINT mcp_installed_binding_types CHECK (
    (jsonb_typeof(facts->'acquisitionKey') = 'string' AND length(facts->>'acquisitionKey') > 0 AND
     jsonb_typeof(facts->'fingerprint') = 'string' AND
     jsonb_typeof(facts->'ownerId') = 'string' AND
     jsonb_typeof(facts->'context') = 'object' AND
     facts->'context'->'actor'->>'tenantId' = tenant_id AND
     facts->'context'->>'acquisitionKey' = facts->>'acquisitionKey' AND
     jsonb_typeof(facts->'tools') = 'array') IS TRUE
  ),
  CONSTRAINT mcp_installed_binding_state CHECK (
    facts->>'state' IN ('preparing','ready','failed','suspended','releasing','released')
  ),
  -- Only a live/suspended binding may point at an approval revision; tombstones carry none.
  CONSTRAINT mcp_installed_binding_approval CHECK (
    ((facts->>'state' IN ('ready','suspended') AND jsonb_typeof(facts->'approvalId') = 'string' AND
      jsonb_typeof(facts->'approvalRevision') = 'number') OR
     facts->>'state' IN ('preparing','failed','releasing','released')) IS TRUE
  )
);
CREATE INDEX mcp_installed_bindings_tenant ON mcp_installed_bindings (tenant_id);
-- One durable binding per platform acquisition key within a tenant (the key already embeds
-- installation, control version and component).
CREATE UNIQUE INDEX mcp_installed_bindings_key ON mcp_installed_bindings (tenant_id, (facts->>'acquisitionKey'));
-- Startup recovery reads only cleanly suspended rows.
CREATE INDEX mcp_installed_bindings_suspended ON mcp_installed_bindings (tenant_id, id)
  WHERE facts->>'state' = 'suspended';
