-- P12c batch 5: workflow debug surface — snapshots gain the pinned canonical
-- spec (compile must bind to the snapshot, not to a moved-on draft), and
-- debug runtime revisions are minted compile records with real digests, a
-- 24h expiry (legacy workflowDebugRuntimeTTL) and manual/http-only triggers
-- (legacy admission rule). Execution triggering is NOT here — it needs the
-- P05 executor; this table is the compile product only.
--   workflow_debug_runtime_revisions — UNIQUE(tenant, revision_digest) = compile idempotency
ALTER TABLE workflow_authoring_snapshots ADD COLUMN canonical_spec jsonb;

CREATE TABLE workflow_debug_runtime_revisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE RESTRICT,
  snapshot_id text NOT NULL REFERENCES workflow_authoring_snapshots (id) ON DELETE RESTRICT,
  behavior_digest text NOT NULL,
  revision_digest text NOT NULL,
  plan_digest text NOT NULL,
  triggers jsonb NOT NULL,
  environment_id text NOT NULL DEFAULT '',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (tenant_id, revision_digest),
  CHECK (behavior_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (revision_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (plan_digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (expires_at > created_at)
);

CREATE INDEX workflow_debug_revisions_workflow
  ON workflow_debug_runtime_revisions (tenant_id, workflow_id, created_at);
