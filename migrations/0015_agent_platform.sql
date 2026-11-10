-- P12a: agent platform authoring — conversational agent records, their single
-- mutable draft, the editor view document, and immutable authoring revisions.
-- Source semantics: TongminLAIC modules agent/aaas authoring (draft CAS,
-- create idempotency fingerprint, editor zoom bound). Admission/release
-- chains (candidates, decisions, releases) arrive with P12b; revision rows
-- minted here are authoring pins and carry NULL candidate/decision until then.
--   agents                — tenant-scoped agent record; name/description are
--                           projected from the current draft's metadata
--   agent_drafts          — exactly one current draft per agent; optimistic
--                           version CAS on every update
--   agent_editor_documents— view-only editor state (never compiled); own CAS
--   agent_revisions       — append-only immutable pins of a validated draft;
--                           no UPDATE path exists anywhere in the platform
CREATE TABLE agents (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  name text NOT NULL,
  bound_workflow_id text,
  version bigint NOT NULL DEFAULT 1,
  idempotency_key text,
  create_fingerprint text,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  CHECK (length(name) > 0 AND length(name) <= 200),
  CHECK (idempotency_key IS NULL OR length(idempotency_key) <= 160),
  CHECK (
    (idempotency_key IS NULL) = (create_fingerprint IS NULL)
  ),
  CHECK (
    create_fingerprint IS NULL OR create_fingerprint ~ '^sha256:[0-9a-f]{64}$'
  ),
  CHECK (version >= 1)
);

-- One current draft per agent.
CREATE TABLE agent_drafts (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  spec jsonb NOT NULL,
  digest text NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, agent_id),
  CHECK (digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (version >= 1)
);

CREATE INDEX agent_drafts_tenant ON agent_drafts (tenant_id, updated_at);

-- Editor view state: presentation only, never participates in compilation.
CREATE TABLE agent_editor_documents (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  draft_id text NOT NULL REFERENCES agent_drafts (id) ON DELETE RESTRICT,
  document jsonb NOT NULL,
  view_digest text NOT NULL,
  view_version bigint NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, agent_id),
  CHECK (view_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (view_version >= 1)
);

-- Immutable authoring revisions: append-only, no updated_at on purpose.
CREATE TABLE agent_revisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL REFERENCES agents (id) ON DELETE RESTRICT,
  canonical_spec jsonb NOT NULL,
  behavior_digest text NOT NULL,
  revision_digest text NOT NULL,
  -- Admission chain references; NULL until P12b mints via candidates/decisions.
  candidate_id text,
  decision_id text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, agent_id, revision_digest),
  CHECK (behavior_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (
    (candidate_id IS NULL) = (decision_id IS NULL)
  )
);

CREATE INDEX agent_revisions_agent ON agent_revisions (tenant_id, agent_id, created_at);
