-- Session owns conversations. Preserve raw migration evidence outside the
-- product model, then remove the former aggregate and its dependent tables.
-- No CASCADE: unknown dependencies must abort the entire migration.
LOCK TABLE collaborations, collaboration_participants, collaboration_messages,
  collaboration_events, collaboration_runs, collaboration_defaults,
  collaboration_entry_plans, collaboration_initial_requests,
  collaboration_context_projections, collaboration_matter_bindings,
  collaboration_resources, collaboration_resource_revisions,
  collaboration_resource_commands, collaboration_resource_projection_jobs,
  collaboration_work, collaboration_work_receipts IN ACCESS EXCLUSIVE MODE;

CREATE TABLE retired_product_records (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id text NOT NULL,
  source_table text NOT NULL,
  record jsonb NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX retired_product_records_tenant_idx ON retired_product_records(tenant_id);

DO $$
DECLARE source_table text;
BEGIN
  FOREACH source_table IN ARRAY ARRAY[
    'collaborations','collaboration_participants','collaboration_messages',
    'collaboration_events','collaboration_runs','collaboration_defaults',
    'collaboration_entry_plans','collaboration_initial_requests',
    'collaboration_context_projections','collaboration_matter_bindings',
    'collaboration_resources','collaboration_resource_revisions',
    'collaboration_resource_commands','collaboration_resource_projection_jobs',
    'collaboration_work','collaboration_work_receipts'
  ] LOOP
    EXECUTE format('INSERT INTO retired_product_records(tenant_id,source_table,record)
      SELECT COALESCE(row->>''tenant_id'',c.tenant_id,r.tenant_id),%L,row
      FROM (SELECT to_jsonb(t) AS row FROM %I t) records
      LEFT JOIN collaborations c ON c.id=row->>''collaboration_id''
      LEFT JOIN collaboration_runs r ON r.id=row->>''run_id''',source_table,source_table);
  END LOOP;
END $$;

-- This archive has no product API or writer. Explicit account erasure still
-- deletes its tenant-owned rows through the existing purge transaction.
CREATE TRIGGER retired_product_write_guard
BEFORE INSERT OR UPDATE OR DELETE ON retired_product_records
FOR EACH ROW EXECUTE FUNCTION retired_product_write_guard();

ALTER TABLE skill_upgrade_requests DROP COLUMN collaboration_id;
ALTER TABLE assistant_sessions DROP COLUMN collaboration_id;
ALTER TABLE session_matter_bindings RENAME COLUMN collaboration_id TO session_id;

DROP TABLE collaboration_work_receipts, collaboration_work,
  collaboration_resource_projection_jobs, collaboration_resource_revisions,
  collaboration_resource_commands, collaboration_resources,
  collaboration_context_projections, collaboration_entry_plans,
  collaboration_initial_requests, collaboration_defaults,
  collaboration_matter_bindings, collaboration_runs, collaboration_events,
  collaboration_messages, collaboration_participants, collaborations;
DROP FUNCTION enqueue_collaboration_resource_projection();
DROP FUNCTION bump_collaboration_membership_version();

-- Existing links remain resolvable; no caller can mint another legacy identity.
CREATE OR REPLACE FUNCTION session_retired_alias_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('keeco.purge', true) = 'on' THEN RETURN OLD; END IF;
  IF TG_OP <> 'INSERT' AND OLD.source_kind IN ('assistant','collaboration') THEN
    RAISE EXCEPTION 'Historical product aliases are read-only' USING ERRCODE = '55000';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.source_kind IN ('assistant','collaboration') THEN
    IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM session_aliases a
      WHERE a.tenant_id=NEW.tenant_id AND a.source_kind=NEW.source_kind
        AND a.source_id=NEW.source_id AND a.session_id=NEW.session_id) THEN
      RETURN NULL;
    END IF;
    RAISE EXCEPTION 'Retired product aliases cannot be created' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
