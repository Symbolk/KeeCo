-- Skill Hub acquisitions and skill use facts (community / linkee.ac.cn).
-- Acquisitions are the durable receipt of the preview → confirm exchange:
-- crash recovery, idempotent re-confirmation, and "same
-- tenant/source/version/digest reuses the local revision" all read this
-- table, never process memory. Use facts keep discovered / read / applied
-- as three different kinds of evidence — browsing a directory never counts
-- as applying a skill.
CREATE TABLE skill_hub_acquisitions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  token text NOT NULL,
  actor_user_id text NOT NULL,
  source_key text NOT NULL,
  remote_asset_id text NOT NULL CHECK (remote_asset_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  publish_source text,
  requested_version text,
  actual_version text,
  archive_digest text CHECK (archive_digest IS NULL OR archive_digest ~ '^sha256:[0-9a-f]{64}$'),
  manifest_digest text CHECK (manifest_digest IS NULL OR manifest_digest ~ '^sha256:[0-9a-f]{64}$'),
  entry_content_digest text CHECK (entry_content_digest IS NULL OR entry_content_digest ~ '^sha256:[0-9a-f]{64}$'),
  source_kind text CHECK (source_kind IS NULL OR source_kind IN ('archive', 'url')),
  source_url text,
  final_url text,
  fetched_at timestamptz,
  inspection_version integer NOT NULL DEFAULT 1,
  findings jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL CHECK (status IN ('previewing', 'previewed', 'confirming', 'installed', 'failed')),
  failure jsonb,
  installable boolean NOT NULL DEFAULT false,
  local_skill_id text,
  local_revision_id text,
  publication_digest text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, token)
);

-- Exactly one installed acquisition per tenant/source/asset/version/digest.
CREATE UNIQUE INDEX skill_hub_acquisitions_installed_fingerprint
  ON skill_hub_acquisitions (tenant_id, source_key, remote_asset_id, actual_version, archive_digest)
  WHERE status = 'installed';

CREATE INDEX skill_hub_acquisitions_tenant_status
  ON skill_hub_acquisitions (tenant_id, status);

CREATE INDEX skill_hub_acquisitions_tenant_asset
  ON skill_hub_acquisitions (tenant_id, remote_asset_id);

CREATE TABLE skill_use_facts (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  principal_user_id text NOT NULL,
  session_id text,
  input_id text,
  run_id text,
  call_id text,
  skill_id text NOT NULL,
  revision_id text,
  publication_digest text,
  entry_content_digest text,
  reference_digests jsonb NOT NULL DEFAULT '[]'::jsonb,
  use_kind text NOT NULL CHECK (use_kind IN ('discovered', 'read', 'applied')),
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, dedupe_key)
);

CREATE INDEX skill_use_facts_tenant_skill_kind
  ON skill_use_facts (tenant_id, skill_id, use_kind);

CREATE INDEX skill_use_facts_tenant_session
  ON skill_use_facts (tenant_id, session_id);

CREATE INDEX skill_use_facts_tenant_run
  ON skill_use_facts (tenant_id, run_id);
