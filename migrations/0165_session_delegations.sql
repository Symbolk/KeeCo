-- 0165_session_delegations.sql
-- US07 parent/child delegation + durable session questions
-- (runtime/UNIFIED-SESSION-CONTRACTS.md §8/§10, DC03/DC06/B09/R10).
--
-- Child Runs stay in the agent_runs ledger (the only execution authority);
-- these rows own the DELEGATION relation: minimal context, the result
-- contract, caps, exclusive resource claims and the recovery capability the
-- author declared. Questions are session-level durable facts that outlive the
-- asking run; there is deliberately NO deadline column — a question never
-- times out into an approval (审批无超时默认批准).

CREATE TABLE IF NOT EXISTS session_delegations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  session_id text NOT NULL REFERENCES sessions (id),
  parent_run_id text NOT NULL,
  child_run_id text,
  kind text NOT NULL CHECK (kind IN ('task', 'code')),
  task_prompt text NOT NULL,
  result_schema jsonb NOT NULL,
  -- Minimal context only (B09): the task and its declared inputs.
  context jsonb NOT NULL,
  recovery_capability text CHECK (recovery_capability IN ('replay_safe', 'unknown_writes')),
  depth bigint NOT NULL CHECK (depth > 0),
  resource_keys text[] NOT NULL DEFAULT '{}',
  wait_for text[] NOT NULL DEFAULT '{}',
  state text NOT NULL
    CHECK (state IN ('pending', 'dispatched', 'waiting_question', 'awaiting_resolution',
                     'settled', 'failed', 'canceled')),
  result jsonb,
  result_digest text,
  result_valid boolean,
  failure jsonb,
  created_by_type text NOT NULL CHECK (created_by_type IN ('human', 'agent', 'service')),
  created_by_id text NOT NULL,
  authority_ceiling jsonb NOT NULL DEFAULT 'null'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS session_delegations_session_idx
  ON session_delegations (session_id, created_at);
CREATE INDEX IF NOT EXISTS session_delegations_parent_active_idx
  ON session_delegations (tenant_id, session_id, parent_run_id)
  WHERE state IN ('pending', 'dispatched', 'waiting_question', 'awaiting_resolution');
CREATE UNIQUE INDEX IF NOT EXISTS session_delegations_child_run_key
  ON session_delegations (child_run_id) WHERE child_run_id IS NOT NULL;

-- Exclusive per-session resource claims (R10): a held key refuses competing
-- delegations — conflicts serialize through retry, claims are never stolen.
CREATE TABLE IF NOT EXISTS session_delegation_resources (
  tenant_id text NOT NULL,
  session_id text NOT NULL,
  resource_key text NOT NULL,
  delegation_id text NOT NULL,
  released_at timestamptz,
  PRIMARY KEY (tenant_id, session_id, resource_key)
);
CREATE INDEX IF NOT EXISTS session_delegation_resources_holder_idx
  ON session_delegation_resources (tenant_id, session_id, delegation_id)
  WHERE released_at IS NULL;

-- Durable questions (DC03). Single-answer binding is enforced by the store:
-- the first answer wins, divergent later answers conflict, replays are free.
CREATE TABLE IF NOT EXISTS session_questions (
  tenant_id text NOT NULL,
  session_id text NOT NULL REFERENCES sessions (id),
  question_id text NOT NULL,
  question text NOT NULL,
  options jsonb,
  blocking text NOT NULL CHECK (blocking IN ('none', 'dependencies', 'run')),
  asked_by_run text,
  waiting_delegation_ids text[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('asked', 'answered')),
  answer jsonb,
  answered_by_type text CHECK (answered_by_type IN ('human', 'agent', 'service')),
  answered_by_id text,
  answered_at timestamptz,
  follow_up_input_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, session_id, question_id)
);
CREATE INDEX IF NOT EXISTS session_questions_open_idx
  ON session_questions (tenant_id, session_id) WHERE status = 'asked';
