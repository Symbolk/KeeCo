-- 0063: Runtime execution tracking (P21 runtime executions surface).
--
-- Two tables: agent_executions for the agent execution lifecycle
-- (trigger → observe → result → cancel with plugin catalog revisions),
-- and workflow_executions for the workflow delivery/execution tracking.

CREATE TABLE IF NOT EXISTS agent_executions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  agent_id text NOT NULL,
  runtime_revision_id text NOT NULL DEFAULT '',
  runtime_revision_digest text NOT NULL DEFAULT '',
  agent_plan_digest text NOT NULL DEFAULT '',
  trigger_id text NOT NULL DEFAULT '',
  trigger_kind text NOT NULL DEFAULT 'manual',
  runtime_session_id text NOT NULL DEFAULT '',
  conversation_id text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','running','succeeded','failed','cancelled','waiting_input')),
  failure_code text NOT NULL DEFAULT '',
  deadline timestamptz,
  cancel_requested_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  version integer NOT NULL DEFAULT 1,
  result text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent_execution_plugin_pins (
  agent_execution_id text NOT NULL REFERENCES agent_executions (id) ON DELETE CASCADE,
  plugin_key text NOT NULL,
  revision text NOT NULL DEFAULT '',
  pinned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_execution_id, plugin_key)
);

CREATE TABLE IF NOT EXISTS workflow_executions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','running','succeeded','failed','cancelled')),
  failure_code text NOT NULL DEFAULT '',
  deadline timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_executions_tenant_idx ON agent_executions (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS workflow_executions_tenant_idx ON workflow_executions (tenant_id, created_at DESC);
