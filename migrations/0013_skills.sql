-- P11 batch 2: skills lifecycle. Mirrors the legacy skills domain essentials:
--   skills                      — catalog row + latest-revision pointers;
--                                 archive is a status, rows are never deleted.
--   skill_revisions             — immutable content-addressed revisions;
--                                 ready carries manifest+digest, needs_resolution
--                                 carries reason codes and no manifest.
--   skill_revision_revocations  — tombstones, one per revision, never deleted.
--   skill_drafts                — private authoring material; a draft is never
--                                 a runtime capability merely by being saved.
--   skill_assets                — content-addressed asset METADATA only;
--                                 bytes belong to P13 artifacts.
CREATE TABLE skills (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  key text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active',
  latest_revision_id text,
  latest_revision_number bigint NOT NULL DEFAULT 0,
  latest_revision_digest text,
  latest_revision_status text,
  latest_revision_revoked boolean NOT NULL DEFAULT false,
  latest_operations jsonb NOT NULL DEFAULT '[]',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key),
  CHECK (key ~ '^[a-z][a-z0-9_.-]{0,127}$'),
  CHECK (status IN ('active', 'archived')),
  CHECK (latest_revision_status IS NULL OR latest_revision_status IN ('ready', 'needs_resolution'))
);

CREATE TABLE skill_revisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  skill_id text NOT NULL REFERENCES skills (id),
  revision_number bigint NOT NULL,
  status text NOT NULL,
  manifest jsonb,
  manifest_digest text,
  source_digest text NOT NULL,
  reason_codes jsonb NOT NULL DEFAULT '[]',
  revoked boolean NOT NULL DEFAULT false,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, skill_id, revision_number),
  CHECK (revision_number >= 1),
  CHECK (status IN ('ready', 'needs_resolution')),
  CHECK ((status = 'ready') = (manifest IS NOT NULL AND manifest_digest IS NOT NULL)),
  CHECK (manifest_digest IS NULL OR manifest_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (source_digest ~ '^sha256:[0-9a-f]{64}$')
);

CREATE TABLE skill_revision_revocations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  revision_id text NOT NULL REFERENCES skill_revisions (id),
  reason_code text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, revision_id),
  CHECK (reason_code ~ '^[a-z][a-z0-9_.-]{0,127}$')
);

CREATE TABLE skill_drafts (
  tenant_id text NOT NULL,
  skill_id text NOT NULL REFERENCES skills (id),
  owner_user_id text NOT NULL,
  source_ref text NOT NULL,
  source_digest text NOT NULL,
  content text NOT NULL,
  content_digest text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, skill_id),
  CHECK (source_ref ~ '^(experience|conversion):' AND length(source_ref) <= 160),
  CHECK (source_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (content_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (length(content) > 0 AND length(content) <= 65536)
);

CREATE TABLE skill_assets (
  tenant_id text NOT NULL,
  content_digest text NOT NULL,
  media_type text NOT NULL,
  size_bytes bigint NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, content_digest),
  CHECK (content_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (size_bytes > 0 AND size_bytes <= 524288)
);

CREATE INDEX skill_revisions_skill ON skill_revisions (tenant_id, skill_id, revision_number);
