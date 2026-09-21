-- P12c: workflow authoring — presentation-free Workflow records, their single
-- mutable draft, editor view document, and append-only revisions. Mirrors the
-- agent authoring invariants (0015): create idempotency pair, one draft per
-- workflow, CAS versions, immutable revisions. Workflow admission/release
-- parity with the agent lifecycle chain lands with the P12c build plane.
CREATE TABLE workflows (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  tags jsonb NOT NULL DEFAULT '[]',
  version bigint NOT NULL DEFAULT 1,
  idempotency_key text,
  create_fingerprint text,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  CHECK (length(name) > 0 AND length(name) <= 256),
  CHECK (idempotency_key IS NULL OR length(idempotency_key) <= 160),
  CHECK ((idempotency_key IS NULL) = (create_fingerprint IS NULL)),
  CHECK (
    create_fingerprint IS NULL OR create_fingerprint ~ '^sha256:[0-9a-f]{64}$'
  ),
  CHECK (version >= 1)
);

CREATE TABLE workflow_drafts (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  spec jsonb NOT NULL,
  digest text NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, workflow_id),
  CHECK (digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (version >= 1)
);

CREATE INDEX workflow_drafts_tenant ON workflow_drafts (tenant_id, updated_at);

CREATE TABLE workflow_editor_documents (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  draft_id text NOT NULL REFERENCES workflow_drafts (id) ON DELETE RESTRICT,
  document jsonb NOT NULL,
  view_digest text NOT NULL,
  view_version bigint NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, workflow_id),
  CHECK (view_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (view_version >= 1)
);

-- Append-only; no updated_at on purpose.
CREATE TABLE workflow_revisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  canonical_spec jsonb NOT NULL,
  behavior_digest text NOT NULL,
  revision_digest text NOT NULL,
  candidate_id text,
  decision_id text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, workflow_id, revision_digest),
  CHECK (behavior_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK ((candidate_id IS NULL) = (decision_id IS NULL))
);

CREATE INDEX workflow_revisions_workflow
  ON workflow_revisions (tenant_id, workflow_id, created_at);

-- Agents bind at most one independent workflow (P12a column existed; enforce
-- the referential link now that workflows are durable).
ALTER TABLE agents
  ADD CONSTRAINT agents_bound_workflow_fk
  FOREIGN KEY (bound_workflow_id) REFERENCES workflows (id) ON DELETE SET NULL;
