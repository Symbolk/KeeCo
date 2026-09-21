-- 0069: Agent debug compile plane + debug execution authority columns (P19 batch 26).
--
-- agent_authoring_snapshots / agent_debug_runtime_revisions mirror the workflow
-- debug compile tables (0062-era workflow_debug_*): a debug snapshot pins the
-- current draft (behavior + view digest), a debug runtime revision is the
-- content-addressed compile product of one snapshot with a 24h TTL.
-- The ALTERs add runtime authority/revision linkage to the 0063 execution
-- tables so debug admissions are tracked as real rows (authority 'debug')
-- instead of faking a run.

CREATE TABLE IF NOT EXISTS agent_authoring_snapshots (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL,
  purpose text NOT NULL DEFAULT 'debug' CHECK (purpose IN ('admission', 'debug')),
  behavior_digest text NOT NULL,
  authority_digest text NOT NULL,
  workflow_bindings jsonb NOT NULL DEFAULT '[]',
  view_digest text NOT NULL DEFAULT '',
  canonical_spec jsonb,
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_authoring_snapshots_tenant_idx
  ON agent_authoring_snapshots (tenant_id, agent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_debug_runtime_revisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL,
  snapshot_id text NOT NULL,
  behavior_digest text NOT NULL,
  revision_digest text NOT NULL,
  plan_digest text NOT NULL,
  execution_mode text NOT NULL DEFAULT 'sandbox'
    CHECK (execution_mode IN ('sandbox', 'platform', 'external')),
  memory_configured boolean NOT NULL DEFAULT false,
  triggers jsonb NOT NULL DEFAULT '[]',
  environment_id text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (tenant_id, revision_digest)
);
CREATE INDEX IF NOT EXISTS agent_debug_runtime_revisions_tenant_idx
  ON agent_debug_runtime_revisions (tenant_id, agent_id, created_at DESC);

ALTER TABLE agent_executions
  ADD COLUMN IF NOT EXISTS runtime_authority text NOT NULL DEFAULT 'production';

ALTER TABLE workflow_executions
  ADD COLUMN IF NOT EXISTS runtime_authority text NOT NULL DEFAULT 'production',
  ADD COLUMN IF NOT EXISTS runtime_revision_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS runtime_revision_digest text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS workflow_plan_digest text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS trigger_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS trigger_kind text NOT NULL DEFAULT 'manual';
