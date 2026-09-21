-- S1 collaboration: coordination layer above the agent-runtime ledger.
-- Collaborations, participants, threads/messages, a monotonic event log per
-- collaboration (EventsAfter replay), and outer runs that wrap inner
-- agent-runtime runs. The outer state machine is the observable contract from
-- the collaboration baseline; the inner run remains the execution authority.
CREATE TABLE collaborations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  kind text NOT NULL,
  purpose text NOT NULL,
  title text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX collaborations_scope_created_idx ON collaborations (tenant_id, workspace_id, created_at);

CREATE TABLE collaboration_participants (
  id text PRIMARY KEY,
  collaboration_id text NOT NULL REFERENCES collaborations (id),
  principal_type text NOT NULL,
  principal_id text NOT NULL,
  role text NOT NULL,
  participant_scope text NOT NULL,
  status text NOT NULL,
  added_by text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT collaboration_participants_identity UNIQUE (collaboration_id, principal_type, principal_id)
);
CREATE INDEX collaboration_participants_collab_idx ON collaboration_participants (collaboration_id);

CREATE TABLE collaboration_messages (
  id text PRIMARY KEY,
  collaboration_id text NOT NULL REFERENCES collaborations (id),
  thread_id text NOT NULL,
  seq bigint NOT NULL,
  type text NOT NULL,
  author_type text NOT NULL,
  author_id text NOT NULL,
  reply_to text,
  content text NOT NULL,
  withdrawn_at timestamptz,
  created_at timestamptz NOT NULL,
  CONSTRAINT collaboration_messages_thread_seq UNIQUE (collaboration_id, thread_id, seq)
);
CREATE INDEX collaboration_messages_collab_idx ON collaboration_messages (collaboration_id, thread_id, seq);

CREATE TABLE collaboration_events (
  collaboration_id text NOT NULL REFERENCES collaborations (id),
  seq bigint NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (collaboration_id, seq)
);

CREATE TABLE collaboration_runs (
  id text PRIMARY KEY,
  collaboration_id text NOT NULL REFERENCES collaborations (id),
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  request_key text NOT NULL,
  request_digest text NOT NULL,
  status text NOT NULL,
  attempt_count bigint NOT NULL,
  max_attempts bigint NOT NULL,
  prompt text NOT NULL,
  inner_run_id text,
  continuation_run_id text,
  failure_code text,
  failure_message text,
  waiting jsonb,
  version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT collaboration_runs_request UNIQUE (tenant_id, workspace_id, request_key)
);
CREATE INDEX collaboration_runs_collab_idx ON collaboration_runs (collaboration_id, created_at);
CREATE INDEX collaboration_runs_status_idx ON collaboration_runs (status);
