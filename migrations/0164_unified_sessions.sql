-- 0164_unified_sessions.sql
-- Unified neutral Session domain (US02, runtime/UNIFIED-SESSION-CONTRACTS.md §3).
--
-- One neutral product Session identity above conversation, long-horizon work
-- and on-demand collaboration. No mode column: title, participants,
-- capabilities and execution strategy are never identity. The run ledger
-- (agent_runs) stays the ONLY execution authority; these tables own product
-- identity, admission, access control, interaction/wait facts and resource
-- relations.
--
-- Legacy roots become aliases, not merged by similarity: assistant_sessions
-- and collaborations each map to exactly one session row (ids are preserved
-- where unambiguous — both are uuid v7 entity ids). Old execution rows are
-- never rewritten into new-authority shapes; backfilled runs keep run_role
-- NULL so the one-live-root invariant governs the new path only.

CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  owner_type text NOT NULL DEFAULT 'human',
  owner_id text NOT NULL,
  lifecycle text NOT NULL DEFAULT 'open'
    CHECK (lifecycle IN ('open', 'archived', 'tombstoned')),
  title text NOT NULL DEFAULT '',
  -- Optimistic concurrency for product edits (rename/archive).
  revision bigint NOT NULL DEFAULT 0,
  -- Control-surface revision: stop/continue/cancel-queued CAS against it.
  control_revision bigint NOT NULL DEFAULT 0,
  -- Bumped on membership/grant changes; invalidates cursors and streams.
  policy_revision bigint NOT NULL DEFAULT 0,
  -- Monotonic stop epoch: dispatch admission re-checks at one point (T3).
  stop_epoch bigint NOT NULL DEFAULT 0,
  main_run_id text,
  -- Next 1-based input seq to allocate (post-increment); events are 0-based.
  next_input_seq bigint NOT NULL DEFAULT 1,
  next_event_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Composite target for tenant-safe foreign keys from other tables.
  CONSTRAINT sessions_id_tenant UNIQUE (id, tenant_id)
);
CREATE INDEX IF NOT EXISTS sessions_scope_idx
  ON sessions (tenant_id, workspace_id, updated_at DESC);

-- Migration-source registry: one legacy root maps to exactly one session;
-- lookups by source key only, never title-similarity merges (S14).
CREATE TABLE IF NOT EXISTS session_aliases (
  tenant_id text NOT NULL,
  source_kind text NOT NULL,
  source_id text NOT NULL,
  session_id text NOT NULL REFERENCES sessions (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, source_kind, source_id)
);
CREATE INDEX IF NOT EXISTS session_aliases_session_idx ON session_aliases (session_id);

-- Membership with explicit, revocable history grants (contract §6). Agent
-- delegations are NOT memberships; they live in the delegation facts.
CREATE TABLE IF NOT EXISTS session_memberships (
  id text PRIMARY KEY,
  session_id text NOT NULL REFERENCES sessions (id),
  tenant_id text NOT NULL,
  principal_type text NOT NULL CHECK (principal_type IN ('human', 'agent', 'service')),
  principal_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'editor', 'reviewer', 'viewer')),
  history_grant boolean NOT NULL DEFAULT false,
  history_from_input_seq bigint,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited', 'removed')),
  policy_revision bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_memberships_principal UNIQUE (session_id, principal_type, principal_id)
);
CREATE INDEX IF NOT EXISTS session_memberships_session_idx
  ON session_memberships (session_id, status);

-- Draft submission credentials: issued before the first send, consumed by
-- exactly one idempotent submit. Opening the composer creates NOTHING.
CREATE TABLE IF NOT EXISTS session_drafts (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  actor_id text NOT NULL,
  submission_token text NOT NULL UNIQUE,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS session_drafts_owner_idx
  ON session_drafts (tenant_id, actor_id, created_at DESC);

-- Idempotent accept ledger: same token + same payload digest replays the
-- original receipt; a different payload is a conflict (S07). The receipt
-- column preserves the EXACT accepted result for token-based recovery.
CREATE TABLE IF NOT EXISTS session_submissions (
  tenant_id text NOT NULL,
  actor_id text NOT NULL,
  submission_token text NOT NULL,
  payload_digest text NOT NULL,
  status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted', 'not_accepted')),
  receipt jsonb,
  session_id text,
  input_id text,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, actor_id, submission_token)
);

-- Control-op idempotency (T3): one controlToken = one durable decision.
CREATE TABLE IF NOT EXISTS session_controls (
  control_token text PRIMARY KEY,
  session_id text NOT NULL REFERENCES sessions (id),
  tenant_id text NOT NULL,
  actor_type text NOT NULL,
  actor_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('stop', 'continue', 'cancel_queued')),
  expected_control_revision bigint NOT NULL,
  outcome text NOT NULL DEFAULT 'pending'
    CHECK (outcome IN ('pending', 'acknowledged', 'target_settled',
                       'control_revision_conflict', 'rejected')),
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);
CREATE INDEX IF NOT EXISTS session_controls_session_idx
  ON session_controls (session_id, created_at DESC);

-- Inputs with separated evidence dimensions (T2): acceptance, queueing,
-- runtime hand-off and adoption are different facts. authority_ceiling keeps
-- the ORIGINAL submitter's permission bound; queued inputs never merge into
-- a broader principal (S13).
CREATE TABLE IF NOT EXISTS session_inputs (
  id text PRIMARY KEY,
  session_id text NOT NULL REFERENCES sessions (id),
  tenant_id text NOT NULL,
  input_seq bigint NOT NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('human', 'agent', 'service')),
  actor_id text NOT NULL,
  authority_ceiling jsonb NOT NULL DEFAULT 'null'::jsonb,
  kind text NOT NULL CHECK (kind IN ('advance', 'steer', 'queue', 'context')),
  target_run_id text,
  expected_control_revision bigint,
  content jsonb NOT NULL,
  attachment_version_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'accepted'
    CHECK (status IN ('accepted', 'queued', 'attached', 'runtime_received',
                      'applied', 'processed', 'rejected', 'withdrawn', 'blocked')),
  -- Claim/adoption evidence: claimed_by_run + the requestRef that adopted it.
  claim jsonb,
  blocked_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_inputs_seq UNIQUE (session_id, input_seq)
);
CREATE INDEX IF NOT EXISTS session_inputs_queue_idx
  ON session_inputs (session_id, input_seq)
  WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS session_inputs_session_idx
  ON session_inputs (session_id, created_at);

-- Durable product event stream: one transactionally allocated bigint seq per
-- session (decimal string on the wire). Preview deltas NEVER live here.
CREATE TABLE IF NOT EXISTS session_events (
  session_id text NOT NULL,
  seq bigint NOT NULL,
  event_id text NOT NULL,
  schema_version int NOT NULL DEFAULT 1,
  source_kind text NOT NULL,
  source_id text NOT NULL,
  source_event_id text NOT NULL,
  actor_type text NOT NULL,
  actor_id text NOT NULL,
  cause jsonb,
  type text NOT NULL,
  item_id text,
  item_revision bigint,
  audience text NOT NULL DEFAULT 'members'
    CHECK (audience IN ('members', 'editors', 'owner')),
  payload jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, seq)
);
-- Repeated outbox/projection delivery deduplicates on the source event.
CREATE UNIQUE INDEX IF NOT EXISTS session_events_source_dedupe
  ON session_events (session_id, source_kind, source_event_id);
CREATE INDEX IF NOT EXISTS session_events_items_idx
  ON session_events (session_id, item_id, seq);

-- Semantic item projection: rebuildable, never a second state machine.
CREATE TABLE IF NOT EXISTS session_items (
  id text PRIMARY KEY,
  session_id text NOT NULL,
  tenant_id text NOT NULL,
  kind text NOT NULL,
  parent_item_id text,
  audience text NOT NULL DEFAULT 'members'
    CHECK (audience IN ('members', 'editors', 'owner')),
  revision bigint NOT NULL DEFAULT 0,
  through_seq bigint NOT NULL DEFAULT 0,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_items_session UNIQUE (session_id, id)
);
CREATE INDEX IF NOT EXISTS session_items_kind_idx ON session_items (session_id, kind);

-- Projection watermarks: how far each source log has been folded into each
-- projection. Rebuildable; drives snapshot/subscribe gap-free handoff (E01).
CREATE TABLE IF NOT EXISTS session_projection_offsets (
  session_id text NOT NULL,
  source_kind text NOT NULL,
  source_event_id text NOT NULL,
  projection_kind text NOT NULL,
  durable_offset bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, source_kind, source_event_id, projection_kind)
);

-- Interactions: questions, preference asks and approvals with persistent
-- wait semantics (contract §5.1). blocking_scope keeps independent work
-- running; approvals never auto-approve on timeout.
CREATE TABLE IF NOT EXISTS session_interactions (
  id text PRIMARY KEY,
  session_id text NOT NULL REFERENCES sessions (id),
  tenant_id text NOT NULL,
  run_id text,
  node_key text,
  call_id text,
  kind text NOT NULL CHECK (kind IN ('question', 'preference', 'approval')),
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'answered', 'approved', 'rejected',
                     'expired', 'withdrawn', 'superseded')),
  revision bigint NOT NULL DEFAULT 0,
  question jsonb,
  options jsonb,
  authorization_scope jsonb,
  params_digest text,
  blocking_scope text NOT NULL DEFAULT 'run'
    CHECK (blocking_scope IN ('none', 'dependencies', 'run')),
  dependency_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  answer_target text,
  response_token_hash text,
  response jsonb,
  adopted_by_request text,
  expires_at timestamptz,
  audience text NOT NULL DEFAULT 'members',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS session_interactions_session_idx
  ON session_interactions (session_id, state);
CREATE INDEX IF NOT EXISTS session_interactions_run_idx
  ON session_interactions (run_id) WHERE run_id IS NOT NULL;

-- Goals produce controlled continuation inputs only — no hidden loop. All
-- waits and wakes are durable; stop_epoch gates revival (R09/G02).
CREATE TABLE IF NOT EXISTS session_goals (
  id text PRIMARY KEY,
  session_id text NOT NULL REFERENCES sessions (id),
  tenant_id text NOT NULL,
  revision bigint NOT NULL DEFAULT 0,
  objective text NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'complete', 'stopped', 'budget_exhausted')),
  next_wake timestamptz,
  stop_epoch bigint NOT NULL DEFAULT 0,
  quota jsonb,
  continuation_policy jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Optional coordination facts; business completion is independent of any
-- single Run's terminal status (B10).
CREATE TABLE IF NOT EXISTS session_work_items (
  id text PRIMARY KEY,
  session_id text NOT NULL REFERENCES sessions (id),
  tenant_id text NOT NULL,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'blocked', 'done', 'cancelled')),
  assignee jsonb,
  run_id text,
  artifact_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  completion_condition jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS session_work_items_session_idx ON session_work_items (session_id, status);

-- Four resource relation kinds (contract §12.3). Bytes stay in the
-- artifacts/document authorities; unbinding never rewrites history.
CREATE TABLE IF NOT EXISTS session_resource_links (
  id text PRIMARY KEY,
  session_id text NOT NULL REFERENCES sessions (id),
  tenant_id text NOT NULL,
  relation text NOT NULL CHECK (relation IN
    ('message_reference', 'working_set', 'execution_read', 'artifact_delivery')),
  resource_id text NOT NULL,
  version_ref text NOT NULL,
  source_ref text NOT NULL,
  audience text NOT NULL DEFAULT 'members',
  linked_at timestamptz NOT NULL DEFAULT now(),
  unlinked_at timestamptz
);
CREATE INDEX IF NOT EXISTS session_resource_links_session_idx
  ON session_resource_links (session_id, relation);
-- Idempotent association by standard resource identity.
CREATE UNIQUE INDEX IF NOT EXISTS session_resource_links_identity
  ON session_resource_links (session_id, relation, resource_id, version_ref, source_ref);

-- Typed content relations: corrects/supersedes/retracts and
-- dependsOn/derivedFrom/validatedAgainst, fixed to source versions (§12.1).
CREATE TABLE IF NOT EXISTS session_content_relations (
  id text PRIMARY KEY,
  session_id text NOT NULL REFERENCES sessions (id),
  tenant_id text NOT NULL,
  relation text NOT NULL CHECK (relation IN
    ('corrects', 'supersedes', 'retracts', 'dependsOn', 'derivedFrom', 'validatedAgainst')),
  from_content_ref text NOT NULL,
  to_content_ref text NOT NULL,
  created_by text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS session_content_relations_from_idx
  ON session_content_relations (session_id, from_content_ref);
CREATE INDEX IF NOT EXISTS session_content_relations_to_idx
  ON session_content_relations (session_id, to_content_ref);

-- Whitelisted GenUI surfaces: schema-versioned renderer key + dataRevision;
-- historical surfaces recover without the current market catalog (§12.4).
CREATE TABLE IF NOT EXISTS session_surfaces (
  session_id text NOT NULL,
  surface_id text NOT NULL,
  tenant_id text NOT NULL,
  schema_version int NOT NULL DEFAULT 1,
  renderer_key text NOT NULL,
  data_revision bigint NOT NULL DEFAULT 0,
  components jsonb NOT NULL,
  source_call_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, surface_id)
);

-- Surface actions: short-lived tokens, idempotent results, current-scope
-- admission. Old tokens never regain lapsed grants.
CREATE TABLE IF NOT EXISTS session_surface_actions (
  id text PRIMARY KEY,
  session_id text NOT NULL,
  surface_id text NOT NULL,
  action_key text NOT NULL,
  action_token_hash text NOT NULL,
  base_data_revision bigint NOT NULL,
  params jsonb,
  outcome text NOT NULL DEFAULT 'pending'
    CHECK (outcome IN ('pending', 'accepted', 'duplicate', 'conflict', 'rejected')),
  result jsonb,
  input_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  CONSTRAINT session_surface_actions_surface_fk
    FOREIGN KEY (session_id, surface_id) REFERENCES session_surfaces (session_id, surface_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS session_surface_actions_token
  ON session_surface_actions (action_token_hash);

-- Delivery manifests: pinned versions/digests/targets; per-target receipts
-- keep partial and unknown honest (B06/B07).
CREATE TABLE IF NOT EXISTS session_delivery_manifests (
  id text PRIMARY KEY,
  session_id text NOT NULL REFERENCES sessions (id),
  tenant_id text NOT NULL,
  items jsonb NOT NULL,
  targets jsonb NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_approval', 'approved', 'executing',
                      'partial', 'completed', 'failed')),
  receipts jsonb NOT NULL DEFAULT '[]'::jsonb,
  approval_interaction_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS session_delivery_manifests_session_idx
  ON session_delivery_manifests (session_id, status);

-- ---- Run ledger extension --------------------------------------------------
-- The unified session references runs; runs gain session/parent/role columns.
-- Existing rows keep NULL (legacy authority, excluded from the one-live-root
-- invariant — they are read-only history under the old writer).
ALTER TABLE agent_runs
  ADD COLUMN IF NOT EXISTS session_id text,
  ADD COLUMN IF NOT EXISTS parent_run_id text,
  ADD COLUMN IF NOT EXISTS run_role text
    CHECK (run_role IS NULL OR run_role IN ('root', 'child', 'continuation')),
  ADD COLUMN IF NOT EXISTS sealed_strategy text
    CHECK (sealed_strategy IS NULL OR sealed_strategy IN ('agent', 'graph')),
  ADD COLUMN IF NOT EXISTS session_stop_epoch bigint,
  ADD COLUMN IF NOT EXISTS context_snapshot_ref text;

ALTER TABLE agent_runs
  DROP CONSTRAINT IF EXISTS agent_runs_session_tenant_fk;
ALTER TABLE agent_runs
  ADD CONSTRAINT agent_runs_session_tenant_fk
  FOREIGN KEY (session_id, tenant_id) REFERENCES sessions (id, tenant_id);

CREATE INDEX IF NOT EXISTS agent_runs_session_idx
  ON agent_runs (session_id) WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_runs_parent_idx
  ON agent_runs (parent_run_id) WHERE parent_run_id IS NOT NULL;

-- Constructive one-non-terminal-root guarantee (contract §2): a partial
-- unique index, not an in-process idle check. Root and continuation runs
-- both hold the mainline slot (a continuation IS the next root); children
-- never do. Applies to the new unified path; backfilled legacy rows keep
-- run_role NULL and stay outside it.
CREATE UNIQUE INDEX IF NOT EXISTS agent_runs_one_live_root_per_session
  ON agent_runs (session_id)
  WHERE session_id IS NOT NULL AND run_role IN ('root', 'continuation')
    AND status IN ('pending', 'running', 'canceling');

-- ---- Legacy-root alias backfill (read-only mapping, M01 prep) ----------------
-- Preserve ids where unambiguous (both are uuid v7 entity ids); every
-- assistant session and collaboration maps to exactly one unified session.
-- No similarity merges, no rewriting of legacy execution rows.

INSERT INTO sessions (id, tenant_id, workspace_id, owner_type, owner_id, lifecycle,
                      title, revision, control_revision, policy_revision, stop_epoch,
                      created_at, updated_at)
SELECT s.id, s.tenant_id,
       COALESCE(c.workspace_id, ''),
       'human', s.owner_user_id,
       CASE WHEN s.archived THEN 'archived' ELSE 'open' END,
       s.title, s.revision, 0, 0, 0,
       s.created_at, s.updated_at
FROM assistant_sessions s
LEFT JOIN collaborations c ON c.id = s.collaboration_id
ON CONFLICT (id) DO NOTHING;

INSERT INTO session_aliases (tenant_id, source_kind, source_id, session_id)
SELECT s.tenant_id, 'assistant', s.id, s.id
FROM assistant_sessions s
ON CONFLICT (tenant_id, source_kind, source_id) DO NOTHING;

INSERT INTO session_memberships (id, session_id, tenant_id, principal_type, principal_id,
                                 role, history_grant, status, policy_revision)
SELECT 'mbr-' || s.id, s.id, s.tenant_id, 'human', s.owner_user_id,
       'owner', true, 'active', 0
FROM assistant_sessions s
ON CONFLICT (session_id, principal_type, principal_id) DO NOTHING;

-- Collaborations become aliases too (their coordination structures stay in
-- the collaboration package; only the root identity maps here). A
-- collaboration already referenced by an assistant session maps onto THAT
-- session (assistant_sessions.collaboration_id is UNIQUE, so at most one);
-- the rest become their own session rows. Owner falls back to any human
-- participant, then any participant; collaborations with no participant at
-- all get no session and no alias (nothing to preserve).
INSERT INTO sessions (id, tenant_id, workspace_id, owner_type, owner_id, lifecycle,
                      title, revision, control_revision, policy_revision, stop_epoch,
                      created_at, updated_at)
SELECT c.id, c.tenant_id, c.workspace_id, p.principal_type, p.principal_id, 'open',
       c.title, 0, 0, 0, 0, c.created_at, c.updated_at
FROM collaborations c
LEFT JOIN assistant_sessions s ON s.collaboration_id = c.id
JOIN LATERAL (
  SELECT cp.principal_type, cp.principal_id
  FROM collaboration_participants cp
  WHERE cp.collaboration_id = c.id
  ORDER BY (CASE WHEN cp.role = 'owner' AND cp.principal_type = 'human' THEN 0
                 WHEN cp.principal_type = 'human' THEN 1
                 ELSE 2 END),
           cp.created_at ASC
  LIMIT 1
) p ON true
WHERE s.id IS NULL
ON CONFLICT (id) DO NOTHING;

INSERT INTO session_aliases (tenant_id, source_kind, source_id, session_id)
SELECT c.tenant_id, 'collaboration', c.id, COALESCE(s.id, c.id)
FROM collaborations c
LEFT JOIN assistant_sessions s ON s.collaboration_id = c.id
JOIN sessions sess ON sess.id = COALESCE(s.id, c.id)
ON CONFLICT (tenant_id, source_kind, source_id) DO NOTHING;

-- Standalone legacy roots need owner memberships too, including agent-led roots.
-- Conflict keys make this safe when assistant memberships already exist.
INSERT INTO session_memberships (id, session_id, tenant_id, principal_type, principal_id,
                                 role, history_grant, status, policy_revision)
SELECT 'mbr-' || s.id, s.id, s.tenant_id, s.owner_type, s.owner_id,
       'owner', true, 'active', 0
FROM sessions s
JOIN session_aliases a ON a.session_id = s.id AND a.source_kind = 'collaboration'
ON CONFLICT (session_id, principal_type, principal_id) DO NOTHING;

-- Bind historical assistant activities' runs to their unified sessions.
-- run_role stays NULL: legacy rows keep legacy authority; the one-live-root
-- index only governs runs created by the unified path.
UPDATE agent_runs r
SET session_id = m.session_id
FROM (
  SELECT DISTINCT a.run_id, a.session_id
  FROM assistant_activities a
  JOIN sessions s ON s.id = a.session_id
  WHERE a.run_id IS NOT NULL
) m
WHERE r.id = m.run_id AND r.session_id IS NULL;
