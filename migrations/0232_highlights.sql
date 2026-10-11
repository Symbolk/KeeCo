-- Highlights (重点): one Highlight entity per marked fact (design
-- docs/plans/2026-10-11-highlights-design.md §9). The three read levels
-- (session / project / personal) are permission-filtered projections of the
-- same rows — never copies, never audience widening.
--
-- Additive only. No existing table is touched.

CREATE TABLE IF NOT EXISTS highlights (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  -- The read scope that owns the marking itself. Session highlights roll up
  -- into their project's listing by query (session → project membership),
  -- not by duplicating rows.
  scope_kind text NOT NULL CHECK (scope_kind IN ('session', 'project', 'personal')),
  -- session id / project id / identity account id (personal scope follows
  -- the memory scope model: the account, not the login user).
  scope_id text NOT NULL,
  type text NOT NULL CHECK (
    type IN ('memory_change', 'authorization', 'decision', 'observation', 'quote', 'file', 'milestone')
  ),
  -- Who marked. Humans are real identity users; system rows name the
  -- discovery stream. actor fields are server-assigned only — a client
  -- body never carries them.
  actor_kind text NOT NULL CHECK (actor_kind IN ('human', 'system')),
  actor_id text NOT NULL,
  title text NOT NULL DEFAULT '',
  note text,
  -- Why it matters (system candidates carry their evidence here).
  reason text,
  excerpt text,
  -- What was marked, as an authority reference the server re-verifies on
  -- every read; derived excerpts are suppressed once the source is gone.
  source_kind text NOT NULL CHECK (
    source_kind IN ('session_item', 'memory_record', 'tool_approval', 'artifact_version', 'session')
  ),
  source_id text NOT NULL,
  -- { itemId, quote, prefix, suffix, revision?, versionRef? } — quote must
  -- match the source text exactly at mark time; prefix/suffix detect drift.
  source_locator jsonb,
  -- Authority identity of the underlying event; suppression and redelivery
  -- dedupe match on it.
  source_event_key text NOT NULL,
  -- Anti-noise key for system rows: one system highlight per key, so
  -- routine repeats (e.g. the same tool re-approved in one session) collapse.
  system_key text,
  -- The fact as it stood when marked (design §2: authority event facts are
  -- never rewritten by later state changes; current state is re-derived).
  occurrence jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'dismissed')),
  featured_at timestamptz,
  featured_by text,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  dismissed_at timestamptz,
  dismissed_by text
);

CREATE UNIQUE INDEX IF NOT EXISTS highlights_system_key
  ON highlights (system_key) WHERE actor_kind = 'system';
CREATE INDEX IF NOT EXISTS highlights_scope_list
  ON highlights (scope_kind, scope_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS highlights_source
  ON highlights (source_kind, source_id);
CREATE INDEX IF NOT EXISTS highlights_tenant
  ON highlights (tenant_id, created_at DESC);

-- Human dismissal suppression (design §5): a dismissed (source event +
-- locator, type, scope) can never be re-created by the system — retries,
-- rephrasing and score changes all land on the same key.
CREATE TABLE IF NOT EXISTS highlight_suppressions (
  tenant_id text NOT NULL,
  scope_kind text NOT NULL,
  scope_id text NOT NULL,
  type text NOT NULL,
  source_kind text NOT NULL,
  source_id text NOT NULL,
  locator_hash text NOT NULL DEFAULT '',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_kind, scope_id, type, source_kind, source_id, locator_hash)
);

-- Per-user display state (hide-for-me, personal pin). Never overrides the
-- shared entity's status.
CREATE TABLE IF NOT EXISTS highlight_user_state (
  user_id text NOT NULL,
  highlight_id text NOT NULL REFERENCES highlights (id) ON DELETE CASCADE,
  hidden boolean NOT NULL DEFAULT false,
  pinned boolean NOT NULL DEFAULT false,
  pin_updated_at timestamptz,
  PRIMARY KEY (user_id, highlight_id)
);

-- Operation log: create / edit / dismiss / restore / hide / pin / feature.
CREATE TABLE IF NOT EXISTS highlight_ops (
  id text PRIMARY KEY,
  highlight_id text NOT NULL,
  op text NOT NULL,
  actor_kind text NOT NULL,
  actor_id text NOT NULL,
  detail jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS highlight_ops_highlight ON highlight_ops (highlight_id, at);

-- Discovery stream checkpoints (event-driven + semantic): restart-safe
-- cursor and last outcome per stream, so "pending / failed / none found"
-- stay distinguishable (design §8.2.4).
CREATE TABLE IF NOT EXISTS highlights_discovery_state (
  stream text PRIMARY KEY,
  cursor timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'failed', 'pending')),
  detail jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
