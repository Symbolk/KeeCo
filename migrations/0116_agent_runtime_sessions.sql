-- 0116: Production runtime sessions for the legacy agent launch/trigger
-- surface. A session pins the installed publication a launch resolved and
-- carries the runtime/conversation identities the frozen frontend replays in
-- the manual trigger body. Sessions are authorization records, not execution
-- state: the native Run ledger remains the only execution authority.

CREATE TABLE IF NOT EXISTS agent_runtime_sessions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  installation_id text NOT NULL,
  agent_id text NOT NULL,
  runtime_revision_id text NOT NULL DEFAULT '',
  runtime_revision_digest text NOT NULL DEFAULT '',
  agent_plan_digest text NOT NULL DEFAULT '',
  environment_id text NOT NULL DEFAULT '',
  deployment_revision_id text NOT NULL DEFAULT '',
  deployment_revision_digest text NOT NULL DEFAULT '',
  execution_mode text NOT NULL DEFAULT 'platform'
    CHECK (execution_mode IN ('sandbox', 'platform', 'external')),
  conversation_id text NOT NULL,
  trigger_id text NOT NULL,
  trigger_kind text NOT NULL DEFAULT 'manual'
    CHECK (trigger_kind IN ('conversation', 'http', 'manual')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_runtime_sessions_owner_idx
  ON agent_runtime_sessions (tenant_id, owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_runtime_sessions_agent_idx
  ON agent_runtime_sessions (tenant_id, agent_id, created_at DESC);
