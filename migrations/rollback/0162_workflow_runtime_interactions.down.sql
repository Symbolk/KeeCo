-- Stop admission and export durable interaction/resolution records first.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM workflow_runtime_waits WHERE status = 'pending')
     OR EXISTS (SELECT 1 FROM workflow_effect_resolutions e
       JOIN agent_runs r ON r.id = e.run_id WHERE r.status IN ('pending','running','canceling')) THEN
    RAISE EXCEPTION '0162 rollback requires active interaction runs to be drained/cancelled first';
  END IF;
END $$;
DROP TABLE IF EXISTS workflow_effect_resolutions;
DROP TABLE IF EXISTS workflow_runtime_waits;
