-- CoreMemory starts from the four-scope model. Old memory data is discarded,
-- not imported, mapped, reclassified or exposed through compatibility views.
DROP TRIGGER IF EXISTS memory_legacy_user_write ON identity_users;
DROP TRIGGER IF EXISTS memory_legacy_tenant_write ON identity_tenants;
DROP TRIGGER IF EXISTS memory_legacy_agent_write ON agents;
DROP FUNCTION IF EXISTS memory_legacy_document_write();
DROP FUNCTION IF EXISTS memory_document_value(text,text,jsonb);
DROP FUNCTION IF EXISTS memory_record_document_revision() CASCADE;
DROP TABLE IF EXISTS memory_document_views,memory_scope_cutovers;

CREATE TABLE IF NOT EXISTS memory_records (
  id text PRIMARY KEY,
  scope_kind text NOT NULL CHECK (scope_kind IN ('global','team','personal','agent')),
  scope_id text NOT NULL,
  owner_account_id text REFERENCES identity_accounts(id) ON DELETE CASCADE,
  tenant_id text REFERENCES identity_tenants(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text,
  revision integer NOT NULL CHECK (revision > 0),
  enabled boolean NOT NULL DEFAULT true,
  private boolean NOT NULL DEFAULT false,
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT deleted OR (body IS NULL AND NOT enabled)),
  CHECK (NOT private OR scope_kind='personal')
);
CREATE INDEX IF NOT EXISTS memory_records_scope ON memory_records(scope_kind,scope_id,id);
CREATE TABLE IF NOT EXISTS memory_versions (
  record_id text NOT NULL REFERENCES memory_records(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY(record_id,revision)
);
CREATE TABLE IF NOT EXISTS memory_commands (
  scope_kind text NOT NULL,
  scope_id text NOT NULL,
  command_id text NOT NULL,
  digest text NOT NULL,
  record_id text NOT NULL REFERENCES memory_records(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  PRIMARY KEY(scope_kind,scope_id,command_id)
);

-- Remove records imported by the discarded local prototype; retain new records
-- authored directly in the current engine. This is cleanup, not a data transfer.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
    AND table_name='memory_records' AND column_name='legacy_user_id') THEN
    EXECUTE 'DELETE FROM memory_records WHERE legacy_user_id IS NOT NULL OR source IS NOT NULL';
  END IF;
END $$;
ALTER TABLE memory_records DROP COLUMN IF EXISTS source, DROP COLUMN IF EXISTS legacy_user_id;
ALTER TABLE identity_users DROP COLUMN memory;
ALTER TABLE identity_tenants DROP COLUMN memory;
ALTER TABLE agents DROP COLUMN memory;
ALTER TABLE IF EXISTS collaborations DROP COLUMN IF EXISTS memory;
DROP FUNCTION IF EXISTS core_memory_patch(jsonb,text,text,bigint,text);

DROP TRIGGER IF EXISTS agent_run_terminal_fact ON agent_runs;
DROP FUNCTION IF EXISTS reject_retired_memory_writer() CASCADE;
DROP TABLE IF EXISTS memory_record_versions,memory_record_commands,memory_record_heads CASCADE;
DROP TABLE IF EXISTS memory_experience_versions,memory_experience_commands,memory_experience_heads CASCADE;
DROP TABLE IF EXISTS memory_experience_dependencies,memory_experience_erasure_queue,memory_experience_recall_index CASCADE;
DROP TABLE IF EXISTS memory_consolidation_event_receipts,memory_consolidation_commands,memory_consolidation_attempts,memory_consolidations CASCADE;
DROP TABLE IF EXISTS memory_consolidation_policy_commands,memory_consolidation_policy_versions,memory_consolidation_policies CASCADE;
DROP TABLE IF EXISTS agent_run_terminal_events CASCADE;
DROP TABLE IF EXISTS memory_catalog_records,memory_workbench_push_attempts,memory_workbench_items,memory_stores CASCADE;
