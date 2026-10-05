-- DSH harness migration (handoff §13.2): persisted facts for configuration
-- revisions, management operations, instance/owner associations, session
-- mappings, call correlations, and cleanup tasks. Additive only; every new
-- row is written by the new host/lifecycle code paths. Existing tables keep
-- their meaning; nothing here renames or mutates historical rows.
--
-- Written during development; NOT executed against any real database until
-- the unified verification phase (§0.2, §13.3.8).

-- One immutable configuration revision per (installation, asset). The
-- desired revision is what the last management action saved; the effective
-- revision is what the running generation mounted; volatile candidates that
-- never took effect stay visible as desired ≠ effective (C02.9, V30/V82).
CREATE TABLE IF NOT EXISTS plugin_configuration_revisions (
  id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  asset_digest TEXT NOT NULL,
  layer_identities JSONB NOT NULL,
  compiler_version TEXT NOT NULL,
  desired_at TIMESTAMPTZ,
  validated_at TIMESTAMPTZ,
  effective_at TIMESTAMPTZ,
  secret_references JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (installation_id, revision)
);
CREATE INDEX IF NOT EXISTS plugin_configuration_revisions_installation
  ON plugin_configuration_revisions (installation_id, created_at DESC);

-- One durable management operation (C05.3, §15). Same idempotency key with
-- different target content is rejected by the application before insert;
-- the partial unique index keeps one live row per key.
CREATE TABLE IF NOT EXISTS plugin_management_operations (
  operation_id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  actor TEXT NOT NULL,
  target_version TEXT,
  start_control_version BIGINT NOT NULL,
  phase TEXT NOT NULL,
  result_kind TEXT,
  outcome JSONB,
  owner_fence TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS plugin_management_operations_idem
  ON plugin_management_operations (installation_id, idempotency_key)
  WHERE settled_at IS NULL;
CREATE INDEX IF NOT EXISTS plugin_management_operations_unsettled
  ON plugin_management_operations (installation_id, settled_at)
  WHERE settled_at IS NULL;

-- Resources one unsettled operation acquired, for reverse-order release at
-- recovery (C05.13): release failures stay queryable; a timeout is never a
-- release (I-09).
CREATE TABLE IF NOT EXISTS plugin_operation_resources (
  operation_id TEXT NOT NULL REFERENCES plugin_management_operations (operation_id) ON DELETE CASCADE,
  resource_key TEXT NOT NULL,
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at TIMESTAMPTZ,
  release_error TEXT,
  PRIMARY KEY (operation_id, resource_key)
);

-- Instance/owner association: which generation of which publication serves
-- an installation entry, under which owner fence and scope description
-- (§13.2; never a Cordis object or Symbol — only descriptive strings).
CREATE TABLE IF NOT EXISTS plugin_instance_associations (
  id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL,
  publication_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  role TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  owner_fence TEXT NOT NULL,
  scope_description TEXT,
  generation_id TEXT,
  state TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (installation_id, publication_id, entry_id, owner_id)
);

-- Effective capability identities sealed into bindings (§17.1): metadata
-- only, never executable functions.
CREATE TABLE IF NOT EXISTS plugin_effective_capabilities (
  id TEXT PRIMARY KEY,
  capability_key TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  plugin_key TEXT NOT NULL,
  operation TEXT,
  schema_digest TEXT NOT NULL,
  semantic_version TEXT NOT NULL,
  installation_id TEXT,
  publication_id TEXT NOT NULL,
  side_effect TEXT NOT NULL DEFAULT 'unknown',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (publication_id, capability_key)
);

-- KeeCo conversation/run ↔ DSH session mapping (C10.3): exactly one writer
-- fence may advance a session (I-12, C10.10).
CREATE TABLE IF NOT EXISTS agent_session_mappings (
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  dsh_session_id TEXT NOT NULL,
  parent_session_id TEXT,
  publication_id TEXT NOT NULL,
  generation_id TEXT NOT NULL,
  writer_fence TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, dsh_session_id)
);
CREATE INDEX IF NOT EXISTS agent_session_mappings_conversation
  ON agent_session_mappings (tenant_id, conversation_id, created_at DESC);

-- Call correlations preventing duplicate external dispatch and recursive
-- bridging (C10.5–C10.7, V58): intent row first, receipt updates in place.
CREATE TABLE IF NOT EXISTS agent_call_correlations (
  run_id TEXT NOT NULL,
  call_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  dsh_call_id TEXT,
  provider_or_tool TEXT NOT NULL,
  intent_recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  receipt JSONB,
  receipt_recorded_at TIMESTAMPTZ,
  PRIMARY KEY (run_id, call_id)
);
CREATE INDEX IF NOT EXISTS agent_call_correlations_pending
  ON agent_call_correlations (run_id)
  WHERE receipt_recorded_at IS NULL;

-- Cleanup tasks for owners whose release failed or was interrupted
-- (§13.2): a task completes only when the resource owner confirms release.
CREATE TABLE IF NOT EXISTS plugin_cleanup_tasks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  resource_key TEXT NOT NULL,
  stage TEXT NOT NULL,
  last_error TEXT,
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plugin_cleanup_tasks_pending
  ON plugin_cleanup_tasks (next_attempt_at)
  WHERE completed_at IS NULL;
