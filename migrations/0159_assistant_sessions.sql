-- 0159_assistant_sessions.sql
-- 默认助手会话 (docs/ux/prototype-2026-09-28/default-session, D04):
-- KeeCo-owned product projection for the default assistant surface.
--
-- These tables are the access/ownership and display layer ONLY — the
-- authoritative execution state stays in the run ledger (agent_runs) and
-- its events. Every activity row maps to one inner run id; nothing here may
-- report execution success on its own.
--
-- Additive only; no existing table is touched.

-- Draft submission credentials. Opening /assistant creates NOTHING in this
-- table; a credential is issued lazily right before the first send and is
-- the only way a submission is accepted. One token = one idempotent submit.
CREATE TABLE IF NOT EXISTS assistant_drafts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  submission_token TEXT NOT NULL UNIQUE,
  -- Marks reuse: a token consumed by an accepted submission never accepts a
  -- different body (the submissions row carries the content hash).
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS assistant_drafts_owner_idx
  ON assistant_drafts (tenant_id, user_id, created_at DESC);

-- Idempotent accept ledger. (tenant, user, token) is unique; the same token
-- with the same normalized content hash replays the original result, a
-- different hash is a conflict (03-engineering §4).
CREATE TABLE IF NOT EXISTS assistant_submissions (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  submission_token TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'accepted'
    CHECK (status IN ('accepted', 'not_accepted')),
  session_id TEXT,
  input_id TEXT,
  activity_id TEXT,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, submission_token)
);

-- Product sessions. A session exists only after a durable accept — visiting
-- /assistant never creates one (A02). revision drives optimistic
-- concurrency for rename/archive/control; last_event_seq is the event
-- watermark snapshot responses report.
--
-- collaboration_id (session unification U1): every accepted session IS a
-- first-class collaboration (kind='conversation', same id), ensured lazily
-- and idempotently on first accept. The plain runtime logic lives inside
-- collaboration mode; 成果/事项/成员 structures stay absent until a real
-- need materializes them against this same collaboration.
CREATE TABLE IF NOT EXISTS assistant_sessions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '新建对话',
  revision INT NOT NULL DEFAULT 0,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  collaboration_id TEXT UNIQUE REFERENCES collaborations (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_event_seq INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS assistant_sessions_owner_idx
  ON assistant_sessions (tenant_id, owner_user_id, updated_at DESC);

-- Session inputs: committed messages and queued supplements. Queue order is
-- assigned by the server (queue_sequence); withdrawal only allowed while
-- status = 'queued'.
CREATE TABLE IF NOT EXISTS assistant_inputs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES assistant_sessions (id),
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'queued')),
  status TEXT NOT NULL DEFAULT 'committed'
    CHECK (status IN ('committed', 'queued', 'claimed', 'withdrawn')),
  queue_sequence INT,
  text TEXT NOT NULL,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  submission_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_inputs_session_idx
  ON assistant_inputs (session_id, created_at);

-- Activity = one execution interval over one input; the product projection
-- of one inner agent-runtime run. run_id binds it to the ledger; status is
-- a display mapping refreshed by the projector, never written by the HTTP
-- path directly.
CREATE TABLE IF NOT EXISTS assistant_activities (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES assistant_sessions (id),
  input_id TEXT NOT NULL,
  sequence INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'waiting', 'stopping',
                      'ended', 'failed', 'cancelled', 'recovery_required')),
  summary TEXT NOT NULL DEFAULT '',
  run_id TEXT,
  projected_status TEXT,
  projected_output TEXT,
  projected_steps JSONB,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_activities_session_idx
  ON assistant_activities (session_id, sequence);
CREATE UNIQUE INDEX IF NOT EXISTS assistant_activities_run_idx
  ON assistant_activities (run_id) WHERE run_id IS NOT NULL;

-- Product event stream: one monotonic seq per session, server-generated.
-- The browser replays/replays-after-cursor against this table only.
CREATE TABLE IF NOT EXISTS assistant_events (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES assistant_sessions (id),
  seq INT NOT NULL,
  type TEXT NOT NULL,
  activity_id TEXT,
  input_id TEXT,
  entity_revision INT,
  payload JSONB NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, seq)
);

-- Pending questions/approvals. Approval rows mirror a real run tool call
-- (call_id + request digest) so decisions route into the ledger's approval
-- path; question rows are assistant-level asks raised by the service.
CREATE TABLE IF NOT EXISTS assistant_interactions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES assistant_sessions (id),
  activity_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('question', 'approval')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'answered', 'approved', 'rejected', 'expired')),
  revision INT NOT NULL DEFAULT 0,
  question JSONB NOT NULL,
  approval JSONB,
  response_token TEXT NOT NULL UNIQUE,
  response JSONB,
  run_id TEXT,
  call_id TEXT,
  request_digest TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS assistant_interactions_session_idx
  ON assistant_interactions (session_id, created_at);

-- Long-horizon goal (optional; one live goal per session). Status is the
-- display mapping of the drive loop's durable facts.
CREATE TABLE IF NOT EXISTS assistant_goals (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES assistant_sessions (id),
  revision INT NOT NULL DEFAULT 0,
  objective TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'blocked', 'complete', 'budget_exhausted')),
  blocker TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS assistant_goals_live_one
  ON assistant_goals (session_id) WHERE status IN ('active', 'paused', 'blocked');

-- Control idempotency: one row per (session, control token, action); a
-- repeated identical request replays, a conflicting action on the same
-- token refuses.
CREATE TABLE IF NOT EXISTS assistant_controls (
  control_token TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES assistant_sessions (id),
  action TEXT NOT NULL CHECK (action IN ('stop', 'continue')),
  status TEXT NOT NULL DEFAULT 'accepted',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (control_token, action)
);

-- Artifacts: real deliverables with storage evidence. Registered from run
-- receipts (workspace file writes / office outputs), never from model text.
CREATE TABLE IF NOT EXISTS assistant_artifacts (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES assistant_sessions (id),
  revision INT NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  status TEXT NOT NULL DEFAULT 'saving'
    CHECK (status IN ('saving', 'ready', 'failed', 'unavailable')),
  source_activity_id TEXT NOT NULL,
  file_id TEXT,
  storage_key TEXT,
  size_bytes INT,
  preview_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_artifacts_session_idx
  ON assistant_artifacts (session_id, created_at);
