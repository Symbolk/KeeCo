-- Original Session mutations and the authority coordinator take the same lock.
-- A waiting writer rechecks the committed fence before touching the journal.
CREATE FUNCTION keeco_session_handoff_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid text; before_id text; after_id text;
BEGIN
  IF TG_OP <> 'INSERT' THEN before_id := to_jsonb(OLD)->>TG_ARGV[0]; END IF;
  IF TG_OP <> 'DELETE' THEN after_id := to_jsonb(NEW)->>TG_ARGV[0]; END IF;
  IF TG_ARGV[0]='run_id' THEN
    SELECT session_id INTO before_id FROM agent_runs WHERE id=before_id;
    SELECT session_id INTO after_id FROM agent_runs WHERE id=after_id;
  END IF;
  FOR sid IN SELECT DISTINCT value FROM unnest(ARRAY[before_id,after_id]) AS ids(value) WHERE value IS NOT NULL ORDER BY value LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('session-authority:' || sid,0));
    IF EXISTS (
      SELECT 1 FROM sync_handoffs h JOIN sync_handoff_local_owners o ON o.transfer_id=h.transfer_id
      WHERE h.resource_kind='session' AND h.resource_id=sid AND (
        (o.role='source' AND h.phase IN ('freezing','snapshot-ready','target-prepared','source-sealed','target-active','completed'))
        OR (o.role='target' AND h.phase<>'aborted' AND (h.phase NOT IN ('target-active','completed') OR h.superseded_by IS NOT NULL))
      )
    ) THEN RAISE EXCEPTION 'session_authority_frozen_or_sealed' USING ERRCODE='55000'; END IF;
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

DO $$ DECLARE name text; BEGIN
  FOREACH name IN ARRAY ARRAY['sessions','session_aliases','session_memberships','session_submissions','session_controls',
    'session_inputs','session_events','session_items','session_projection_offsets','session_goals','session_questions',
    'session_delegations','session_delegation_resources'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION keeco_session_handoff_fence(%L)',
      name || '_authority_fence', name, CASE WHEN name='sessions' THEN 'id' ELSE 'session_id' END);
  END LOOP;
END $$;

CREATE TRIGGER agent_runs_session_authority_fence BEFORE INSERT OR UPDATE OR DELETE ON agent_runs
  FOR EACH ROW EXECUTE FUNCTION keeco_session_handoff_fence('session_id');
DO $$ DECLARE name text; BEGIN
  FOREACH name IN ARRAY ARRAY['agent_calls','agent_attempts','agent_call_correlations','agent_session_mappings'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION keeco_session_handoff_fence(%L)',
      name || '_session_authority_fence',name,'run_id');
  END LOOP;
END $$;
