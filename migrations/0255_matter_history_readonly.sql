-- Preserve all original IDs, payloads, memberships and Session bindings in place.
-- Product code now exposes authorized history reads only. Account erasure remains
-- available through the existing explicit purge transaction.
CREATE FUNCTION matter_history_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('keeco.purge', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Matter history is read-only' USING ERRCODE = '55000';
END;
$$;
DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'matters','matter_members','matter_events','matter_memories','matter_capture_requests',
    'matter_goal_bindings','matter_goal_binding_revisions','matter_run_contexts',
    'matter_run_goal_binding_refs','matter_facts','matter_relations','matter_reentry_cursors',
    'matter_message_assignments','matter_event_waits','session_matter_bindings'
  ] LOOP
    EXECUTE format('CREATE TRIGGER matter_history_readonly BEFORE INSERT OR UPDATE OR DELETE ON %I
      FOR EACH ROW EXECUTE FUNCTION matter_history_write_guard()', table_name);
  END LOOP;
END $$;
