-- Durable deletion receipts and byte-cleanup work survive removal of identity rows.
CREATE TABLE personal_space_deletions (
  id text PRIMARY KEY,
  target_tenant_id text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('pending_bytes', 'completed')),
  artifact_keys jsonb NOT NULL DEFAULT '[]',
  staging_ids jsonb NOT NULL DEFAULT '[]',
  trace_keys jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

-- Late producers must not resurrect data after deletion, even without a tenant FK.
CREATE FUNCTION reject_purged_tenant_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM personal_space_deletions WHERE target_tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Personal space has been deleted' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT table_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND column_name = 'tenant_id'
      AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE')
  LOOP
    EXECUTE format('CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write()', r.table_name);
  END LOOP;
END;
$$;
