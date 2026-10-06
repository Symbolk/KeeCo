-- Audited 2026-10-06: empty, unreferenced KeeCo tables only.
-- Run with an explicitly configured search_path. Does not apply pending migrations.
-- Existing numbered migrations and their checksums remain unchanged.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $cleanup$
DECLARE
  target_schema text := current_schema();
  table_name text;
  present_tables text[] := ARRAY[]::text[];
  qualified_tables text;
  has_rows boolean;
BEGIN
  IF target_schema IS NULL OR target_schema IN ('public', 'pg_catalog', 'information_schema') THEN
    RAISE EXCEPTION 'An explicit KeeCo schema is required';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('keeco:runtime-admission'), hashtext(target_schema)) THEN
    RAISE EXCEPTION 'runtime_owner_present: stop KeeCo API/Worker before table cleanup';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('keeco:migrations')) THEN
    RAISE EXCEPTION 'A database migration is already running';
  END IF;
  IF to_regclass(format('%I.keeco_schema_migrations', target_schema)) IS NULL THEN
    RAISE EXCEPTION 'KeeCo migration ledger is required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM keeco_schema_migrations WHERE name='0182_retired_product_write_guard.sql') THEN
    RAISE EXCEPTION 'Assistant retirement migration 0182 is required';
  END IF;
  FOREACH table_name IN ARRAY ARRAY[
    'agent_center_favorites',
    'assistant_activities',
    'assistant_artifacts',
    'assistant_controls',
    'assistant_drafts',
    'assistant_events',
    'assistant_goals',
    'assistant_inputs',
    'assistant_interactions',
    'assistant_sessions',
    'assistant_submissions',
    'billing_exchange_rates',
    'matter_event_waits',
    'matter_reentry_cursors',
    'matter_run_goal_binding_refs',
    'plugin_effective_capabilities',
    'plugin_market_configurations',
    'session_content_relations',
    'session_surface_actions',
    'session_work_items'
  ] LOOP
    IF to_regclass(format('%I.%I', target_schema, table_name)) IS NOT NULL THEN
      present_tables := array_append(present_tables, table_name);
    END IF;
  END LOOP;
  IF cardinality(present_tables) = 0 THEN RETURN; END IF;
  SELECT string_agg(format('%I.%I', target_schema, name), ', ' ORDER BY name)
    INTO qualified_tables FROM unnest(present_tables) AS t(name);
  -- Lock the full set before checking emptiness, preventing check/drop races.
  EXECUTE 'LOCK TABLE ' || qualified_tables || ' IN ACCESS EXCLUSIVE MODE';
  FOREACH table_name IN ARRAY present_tables LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I)', target_schema, table_name) INTO has_rows;
    IF has_rows THEN
      RAISE EXCEPTION 'Refusing to drop nonempty table %.%', target_schema, table_name;
    END IF;
  END LOOP;
  -- A single RESTRICT statement permits internal FKs but rejects outside dependencies.
  EXECUTE 'DROP TABLE ' || qualified_tables || ' RESTRICT';
END;
$cleanup$;
COMMIT;
