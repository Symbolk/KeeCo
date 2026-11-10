DO $$
BEGIN
  LOCK TABLE workflow_effect_attestations IN ACCESS EXCLUSIVE MODE;
  IF EXISTS(SELECT 1 FROM workflow_effect_attestations LIMIT 1) THEN
    RAISE EXCEPTION 'Preserve operator attestations before rollback';
  END IF;
  DROP TABLE workflow_effect_attestations;
END $$;
