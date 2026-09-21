-- P16 batches 6/7: Matter (协作事项) storage, a port of the legacy migrations
-- 0341_business_case_continuity.sql + 0342_business_case_goal_bindings.sql +
-- 0343_business_case_run_contexts.sql + 0362_matter_domain_names.sql (rename,
-- applied directly to the final names) + 0363_matter_memory.sql +
-- 0364_matter_capture_requests.sql + 0376_matter_message_assignments.sql +
-- 0377_matter_state_records.sql + 0378_matter_relations.sql +
-- 0379_matter_reentry_cursors.sql + 0380_matter_event_waits.sql +
-- 0381_matter_event_wait_receipt_fanout.sql +
-- 0382_matter_event_wait_host_checkpoint.sql + 0383_matter_workspace_fields.sql
-- + 0388_matter_message_assignment_history.sql.
-- Platform rule: no cross-table foreign keys in the new system, so every
-- legacy REFERENCES clause (tenants/users/collaborations/matters/goal
-- authority tables) is intentionally dropped, same convention as
-- 0031_memory_stores.sql. CHECK constraints, partial indexes and the deferred
-- binding-head semantics (enforced in the repository transaction) are kept.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

-- The stable identity and accountability boundary for one business matter.
-- The 0383 workspace columns (priority/external/tags/due_at/stages/stage_key)
-- are additive display metadata and deliberately NOT part of the sealed
-- run-context digest; they ride on the same row and advance row_version.
CREATE TABLE IF NOT EXISTS matters (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  kind text NOT NULL CHECK(char_length(kind) BETWEEN 1 AND 256),
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '' CHECK(char_length(description) <= 4096),
  fact_revision bigint NOT NULL CHECK(fact_revision > 0),
  accountable_owner_type text NOT NULL DEFAULT 'human'
    CHECK(accountable_owner_type='human'),
  accountable_owner_id text NOT NULL
    CHECK(char_length(accountable_owner_id) BETWEEN 1 AND 256),
  business_object_refs jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK(jsonb_typeof(business_object_refs)='array')
    CHECK(jsonb_array_length(business_object_refs) <= 64),
  policy_refs jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK(jsonb_typeof(policy_refs)='array')
    CHECK(jsonb_array_length(policy_refs) <= 64),
  closure_policy_ref text NOT NULL
    CHECK(char_length(closure_policy_ref) BETWEEN 1 AND 256),
  state text NOT NULL CHECK(state IN ('draft','active','blocked','completed','cancelled')),
  next_event_sequence bigint NOT NULL DEFAULT 2 CHECK(next_event_sequence > 0),
  row_version bigint NOT NULL DEFAULT 1 CHECK(row_version > 0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CHECK(updated_at >= created_at),
  -- 0383 additive workspace projection columns.
  priority text NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  external boolean NOT NULL DEFAULT false,
  tags jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(tags) = 'array')
    CHECK (jsonb_array_length(tags) <= 16),
  due_at timestamptz,
  stages jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(stages) = 'array')
    CHECK (jsonb_array_length(stages) <= 32),
  stage_key text NOT NULL DEFAULT '' CHECK (char_length(stage_key) <= 64),
  UNIQUE(tenant_id,id)
);

CREATE INDEX IF NOT EXISTS matters_tenant_updated_idx
  ON matters(tenant_id,updated_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS matters_owner_updated_idx
  ON matters(tenant_id,accountable_owner_id,updated_at DESC,id DESC);
-- Deadline-ordered board queries stay off the full table (0383).
CREATE INDEX IF NOT EXISTS matters_due_idx
  ON matters (tenant_id, accountable_owner_id, due_at)
  WHERE due_at IS NOT NULL;
-- Tag filters are containment queries over the classification array (0383).
CREATE INDEX IF NOT EXISTS matters_tags_idx
  ON matters USING gin (tags);

-- Matter access is explicit and independent from Collaboration membership.
CREATE TABLE IF NOT EXISTS matter_members (
  tenant_id text NOT NULL,
  matter_id text NOT NULL,
  principal_type text NOT NULL DEFAULT 'human' CHECK(principal_type='human'),
  principal_id text NOT NULL CHECK(char_length(principal_id) BETWEEN 1 AND 256),
  role text NOT NULL CHECK(role IN ('owner','contributor','reviewer','observer')),
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','removed')),
  added_by_type text NOT NULL DEFAULT 'human' CHECK(added_by_type='human'),
  added_by_id text NOT NULL CHECK(char_length(added_by_id) BETWEEN 1 AND 256),
  joined_at timestamptz NOT NULL,
  left_at timestamptz,
  row_version bigint NOT NULL DEFAULT 1 CHECK(row_version > 0),
  PRIMARY KEY(tenant_id,matter_id,principal_type,principal_id),
  CHECK((status='active' AND left_at IS NULL) OR (status='removed' AND left_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS matter_members_one_owner_idx
  ON matter_members(tenant_id,matter_id)
  WHERE role='owner' AND status='active';
CREATE INDEX IF NOT EXISTS matter_members_principal_idx
  ON matter_members(tenant_id,principal_type,principal_id,joined_at DESC)
  WHERE status='active';

-- Many-to-many, lifecycle-aware link between a Collaboration and a Matter.
-- Removed rows are kept for audit; a later rebind receives a new identity.
CREATE TABLE IF NOT EXISTS collaboration_matter_bindings (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  collaboration_id text NOT NULL,
  matter_id text NOT NULL,
  state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','removed')),
  created_by_type text NOT NULL DEFAULT 'human' CHECK(created_by_type='human'),
  created_by_id text NOT NULL CHECK(char_length(created_by_id) BETWEEN 1 AND 256),
  created_at timestamptz NOT NULL,
  removed_by_type text,
  removed_by_id text,
  removed_at timestamptz,
  row_version bigint NOT NULL DEFAULT 1 CHECK(row_version > 0),
  CHECK(
    (state='active' AND removed_by_type IS NULL AND removed_by_id IS NULL AND removed_at IS NULL)
    OR
    (state='removed' AND removed_by_type='human'
      AND char_length(removed_by_id) BETWEEN 1 AND 256 AND removed_at IS NOT NULL)
  ),
  UNIQUE(tenant_id,id)
);

CREATE UNIQUE INDEX IF NOT EXISTS collaboration_matter_bindings_active_idx
  ON collaboration_matter_bindings(tenant_id,collaboration_id,matter_id)
  WHERE state='active';
CREATE INDEX IF NOT EXISTS collaboration_matter_bindings_matter_idx
  ON collaboration_matter_bindings(tenant_id,matter_id,created_at,id)
  WHERE state='active';
CREATE INDEX IF NOT EXISTS collaboration_matter_bindings_collaboration_idx
  ON collaboration_matter_bindings(tenant_id,collaboration_id,created_at,id)
  WHERE state='active';

-- Per-matter monotonic event journal (was business_case_events).
CREATE TABLE IF NOT EXISTS matter_events (
  event_id text NOT NULL,
  tenant_id text NOT NULL,
  matter_id text NOT NULL,
  sequence bigint NOT NULL CHECK(sequence > 0),
  event_type text NOT NULL CHECK(char_length(event_type) BETWEEN 1 AND 128),
  actor_type text NOT NULL CHECK(actor_type IN ('human','agent','service')),
  actor_id text NOT NULL CHECK(char_length(actor_id) BETWEEN 1 AND 256),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(payload)='object'),
  created_at timestamptz NOT NULL,
  PRIMARY KEY(tenant_id,matter_id,sequence),
  UNIQUE(event_id)
);

CREATE INDEX IF NOT EXISTS matter_events_replay_idx
  ON matter_events(tenant_id,matter_id,sequence);

-- Matter memory has its own access boundary (0363). Linking a Collaboration
-- never grants access or copies private memory into this record.
CREATE TABLE IF NOT EXISTS matter_memories (
  tenant_id text NOT NULL,
  matter_id text NOT NULL,
  content text NOT NULL DEFAULT '' CHECK(char_length(content) <= 16384),
  revision bigint NOT NULL CHECK(revision > 0),
  updated_by_id text NOT NULL CHECK(char_length(updated_by_id) BETWEEN 1 AND 256),
  updated_at timestamptz NOT NULL,
  PRIMARY KEY(tenant_id,matter_id)
);

-- Idempotent matter-capture requests (0364).
CREATE TABLE IF NOT EXISTS matter_capture_requests (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  request_key text NOT NULL CHECK (length(request_key) BETWEEN 1 AND 200),
  request_digest text NOT NULL,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, request_key)
);

-- Stable many-to-many identity between a Matter and a Goal (0342 renamed).
-- current_revision_id is only a projection pointer; every contribution
-- contract is immutable in the revision table. The legacy FKs into the Goal
-- authority tables (runtime_collaboration_goals /
-- runtime_collaboration_goal_checkpoints) are dropped with all other
-- cross-table FKs; the deferred binding-head edge is enforced by the
-- repository inside one transaction instead.
CREATE TABLE IF NOT EXISTS matter_goal_bindings (
  id text NOT NULL,
  tenant_id text NOT NULL,
  matter_id text NOT NULL,
  goal_id text NOT NULL,
  current_revision_id text NOT NULL,
  created_at timestamptz NOT NULL,
  row_version bigint NOT NULL DEFAULT 1 CHECK(row_version > 0),
  PRIMARY KEY(tenant_id,id),
  UNIQUE(tenant_id,matter_id,goal_id)
);

CREATE TABLE IF NOT EXISTS matter_goal_binding_revisions (
  id text NOT NULL,
  tenant_id text NOT NULL,
  binding_id text NOT NULL,
  revision bigint NOT NULL CHECK(revision > 0),
  goal_revision_id text NOT NULL CHECK(char_length(goal_revision_id) BETWEEN 1 AND 256),
  goal_owner_user_id text NOT NULL CHECK(char_length(goal_owner_user_id) BETWEEN 1 AND 256),
  goal_id text NOT NULL,
  goal_run_id text NOT NULL,
  goal_checkpoint_version bigint NOT NULL CHECK(goal_checkpoint_version > 0),
  goal_source_run_version bigint NOT NULL CHECK(goal_source_run_version > 0),
  goal_revision bigint NOT NULL CHECK(goal_revision > 0),
  goal_contract_digest text NOT NULL
    CHECK(goal_contract_digest ~ '^sha256:[a-f0-9]{64}$'),
  role text NOT NULL
    CHECK(role IN ('primary','required','supporting','observational')),
  contribution_owner_type text NOT NULL DEFAULT 'human'
    CHECK(contribution_owner_type='human'),
  contribution_owner_id text NOT NULL
    CHECK(char_length(contribution_owner_id) BETWEEN 1 AND 256),
  contribution_criteria jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK(jsonb_typeof(contribution_criteria)='array')
    CHECK(jsonb_array_length(contribution_criteria) <= 16),
  state text NOT NULL
    CHECK(state IN ('proposed','active','fulfilled','waived','superseded','cancelled')),
  supersedes_revision_id text,
  effective_from timestamptz NOT NULL,
  effective_until timestamptz,
  digest text NOT NULL CHECK(digest ~ '^sha256:[a-f0-9]{64}$'),
  created_by_type text NOT NULL DEFAULT 'human' CHECK(created_by_type='human'),
  created_by_id text NOT NULL CHECK(char_length(created_by_id) BETWEEN 1 AND 256),
  created_at timestamptz NOT NULL,
  PRIMARY KEY(tenant_id,id),
  UNIQUE(tenant_id,binding_id,revision),
  CHECK(effective_until IS NULL OR effective_until > effective_from)
);

CREATE INDEX IF NOT EXISTS matter_goal_bindings_matter_idx
  ON matter_goal_bindings(tenant_id,matter_id,created_at,id);
CREATE INDEX IF NOT EXISTS matter_goal_bindings_goal_idx
  ON matter_goal_bindings(tenant_id,goal_id,created_at,id);
CREATE INDEX IF NOT EXISTS matter_goal_binding_revisions_active_idx
  ON matter_goal_binding_revisions(tenant_id,binding_id,revision DESC)
  WHERE state='active';

-- A governed Run keeps its business boundary in an independent relation
-- (0343 renamed). The run tables remain the only execution authorities.
CREATE TABLE IF NOT EXISTS matter_run_contexts (
  tenant_id text NOT NULL,
  collaboration_id text NOT NULL,
  collaboration_run_id text NOT NULL,
  matter_id text NOT NULL,
  matter_fact_revision bigint NOT NULL CHECK(matter_fact_revision > 0),
  matter_row_version bigint NOT NULL CHECK(matter_row_version > 0),
  context_digest text NOT NULL CHECK(context_digest ~ '^sha256:[a-f0-9]{64}$'),
  created_by_type text NOT NULL DEFAULT 'human' CHECK(created_by_type='human'),
  created_by_id text NOT NULL CHECK(char_length(created_by_id) BETWEEN 1 AND 256),
  created_at timestamptz NOT NULL,
  PRIMARY KEY(tenant_id,collaboration_run_id)
);

-- Exact immutable references to the purpose contracts a governed Run was
-- admitted to serve (0343 renamed).
CREATE TABLE IF NOT EXISTS matter_run_goal_binding_refs (
  tenant_id text NOT NULL,
  collaboration_run_id text NOT NULL,
  ordinal integer NOT NULL CHECK(ordinal > 0),
  binding_id text NOT NULL,
  binding_revision_id text NOT NULL,
  binding_revision bigint NOT NULL CHECK(binding_revision > 0),
  binding_revision_digest text NOT NULL
    CHECK(binding_revision_digest ~ '^sha256:[a-f0-9]{64}$'),
  role text NOT NULL
    CHECK(role IN ('primary','required','supporting','observational')),
  goal_revision_id text NOT NULL CHECK(char_length(goal_revision_id) BETWEEN 1 AND 256),
  goal_owner_user_id text NOT NULL CHECK(char_length(goal_owner_user_id) BETWEEN 1 AND 256),
  goal_id text NOT NULL,
  goal_run_id text NOT NULL,
  goal_checkpoint_version bigint NOT NULL CHECK(goal_checkpoint_version > 0),
  goal_source_run_version bigint NOT NULL CHECK(goal_source_run_version > 0),
  goal_revision bigint NOT NULL CHECK(goal_revision > 0),
  goal_contract_digest text NOT NULL
    CHECK(goal_contract_digest ~ '^sha256:[a-f0-9]{64}$'),
  PRIMARY KEY(tenant_id,collaboration_run_id,binding_id),
  UNIQUE(tenant_id,collaboration_run_id,ordinal)
);

CREATE INDEX IF NOT EXISTS matter_run_contexts_matter_idx
  ON matter_run_contexts(tenant_id,matter_id,created_at,collaboration_run_id);
CREATE INDEX IF NOT EXISTS matter_run_goal_refs_revision_idx
  ON matter_run_goal_binding_refs(tenant_id,binding_revision_id);

-- Sourced, versioned statements about a matter (0377). Effective facts of one
-- key form the matter's current truth; everything else is history.
CREATE TABLE IF NOT EXISTS matter_facts (
  tenant_id text NOT NULL,
  fact_id text NOT NULL CHECK (length(fact_id) BETWEEN 1 AND 128),
  matter_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('date', 'text', 'number', 'decision', 'constraint', 'todo')),
  fact_key text NOT NULL CHECK (length(fact_key) BETWEEN 1 AND 128),
  value jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(value) IN ('object', 'array', 'string', 'number')),
  summary text NOT NULL DEFAULT '' CHECK (length(summary) <= 512),
  source_ref text NOT NULL,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL,
  revision bigint NOT NULL CHECK (revision >= 0),
  validity text NOT NULL CHECK (validity IN (
    'candidate', 'effective', 'pending_verification', 'superseded', 'revoked', 'expired')),
  supersedes text NOT NULL DEFAULT '',
  recorded_by_type text NOT NULL,
  recorded_by_id text NOT NULL,
  PRIMARY KEY (tenant_id, fact_id),
  UNIQUE (tenant_id, matter_id, fact_key, revision)
);

CREATE INDEX IF NOT EXISTS matter_facts_current_idx
  ON matter_facts (tenant_id, matter_id, fact_key)
  WHERE validity IN ('effective', 'pending_verification');

-- Typed, sourced, versioned edges between matters (0378). Edges never imply
-- execution.
CREATE TABLE IF NOT EXISTS matter_relations (
  tenant_id text NOT NULL,
  relation_id text NOT NULL CHECK (length(relation_id) BETWEEN 1 AND 128),
  from_matter text NOT NULL,
  to_matter text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('dependency', 'reference', 'blocker')),
  source_ref text NOT NULL,
  version bigint NOT NULL CHECK (version >= 1),
  created_by_type text NOT NULL,
  created_by_id text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, relation_id),
  UNIQUE (tenant_id, from_matter, to_matter, kind)
);

CREATE INDEX IF NOT EXISTS matter_relations_to_idx ON matter_relations (tenant_id, to_matter);

-- Per-user, per-matter reading watermark (0379). Advancing is an explicit
-- user action; background prefetches never move it.
CREATE TABLE IF NOT EXISTS matter_reentry_cursors (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  matter_id text NOT NULL,
  seen_fact_revision bigint NOT NULL DEFAULT 0 CHECK (seen_fact_revision >= 0),
  seen_event_sequence bigint NOT NULL DEFAULT 0 CHECK (seen_event_sequence >= 0),
  seen_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, user_id, matter_id)
);

-- Sourced, correctable relation between one chat message and one matter
-- (0376 + 0388: historical decisions must not prevent a message from
-- returning to a Matter, so currency is enforced by a partial unique index).
CREATE TABLE IF NOT EXISTS matter_message_assignments (
  tenant_id text NOT NULL,
  assignment_id text NOT NULL CHECK (length(assignment_id) BETWEEN 1 AND 128),
  collaboration_id text NOT NULL,
  message_id text NOT NULL CHECK (length(message_id) BETWEEN 1 AND 200),
  matter_id text NOT NULL,
  source text NOT NULL CHECK (source IN ('explicit', 'suggested')),
  confidence double precision NOT NULL DEFAULT 1 CHECK (confidence BETWEEN 0 AND 1),
  assigned_by_type text NOT NULL,
  assigned_by_id text NOT NULL,
  created_at timestamptz NOT NULL,
  superseded_at timestamptz,
  PRIMARY KEY (tenant_id, assignment_id)
);

CREATE INDEX IF NOT EXISTS matter_message_assignments_current_idx
  ON matter_message_assignments (tenant_id, collaboration_id, message_id)
  WHERE superseded_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS matter_message_assignments_current_matter_key
  ON matter_message_assignments (tenant_id, collaboration_id, message_id, matter_id)
  WHERE superseded_at IS NULL;

-- Typed, durable business-event waits (0380 + 0381 fanout + 0382 host
-- checkpoint). One business occurrence may satisfy multiple waits; occurrence
-- identity is recorded in the matter_events journal in the same transaction.
-- The legacy FK to runtime_orchestration_runs is dropped with all other
-- cross-table FKs; the host_target shape CHECK is kept.
CREATE TABLE IF NOT EXISTS matter_event_waits (
  tenant_id text NOT NULL,
  wait_id text NOT NULL CHECK (length(wait_id) BETWEEN 1 AND 128),
  matter_id text NOT NULL,
  object_type text NOT NULL CHECK (object_type IN ('test_result', 'document_version')),
  object_ref text NOT NULL,
  expected_condition text NOT NULL DEFAULT '',
  run_id text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('pending', 'woken', 'cancelled')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL,
  woken_at timestamptz,
  woken_receipt text NOT NULL DEFAULT '',
  host_run_id text,
  host_target jsonb,
  host_active boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, wait_id),
  CONSTRAINT matter_event_wait_host_target_check CHECK ((
    (host_run_id IS NULL AND host_target IS NULL AND NOT host_active) OR
    (host_run_id IS NOT NULL AND host_target IS NOT NULL AND
      jsonb_typeof(host_target) = 'object' AND
      host_target ?& ARRAY['RunID','HostRound','GoalRevision','RunVersion','GoalID','Deadline'] AND
      host_target->>'RunID' = host_run_id AND
      run_id = host_run_id AND
      (host_target->>'HostRound')::integer BETWEEN 1 AND 64 AND
      (host_target->>'GoalRevision')::integer > 0 AND
      (host_target->>'RunVersion')::bigint > 0 AND
      length(host_target->>'GoalID') > 0 AND length(host_target->>'Deadline') > 0)
  ) IS TRUE)
);

CREATE INDEX IF NOT EXISTS matter_event_waits_pending_idx
  ON matter_event_waits (tenant_id, object_type, object_ref)
  WHERE status = 'pending';
-- 0381 final shape: receipt uniqueness is scoped to one matter so one
-- occurrence may legally fan out to several waits.
CREATE INDEX IF NOT EXISTS matter_event_waits_receipt_idx
  ON matter_event_waits (tenant_id, matter_id, woken_receipt)
  WHERE woken_receipt <> '';
CREATE UNIQUE INDEX IF NOT EXISTS matter_event_waits_active_host_idx
  ON matter_event_waits(tenant_id, host_run_id) WHERE host_active;

COMMIT;
