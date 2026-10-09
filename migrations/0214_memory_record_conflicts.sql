-- Replace the unnamed status check from 0204 without relying on PostgreSQL's
-- generated suffix. Keep identity, owner and namespace constraints intact.
DO $$
DECLARE status_constraint text;
BEGIN
  SELECT conname INTO STRICT status_constraint FROM pg_constraint
  WHERE conrelid='memory_record_heads'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%status%';
  EXECUTE format('ALTER TABLE memory_record_heads DROP CONSTRAINT %I', status_constraint);
END $$;
ALTER TABLE memory_record_heads ADD CONSTRAINT memory_record_status_check
  CHECK (data->>'status' IN ('active','conflicted','superseded','revoked'));
