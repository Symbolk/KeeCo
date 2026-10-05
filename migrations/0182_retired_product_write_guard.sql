-- Retired product tables remain historical evidence only. Their original
-- migrations/checksums and rows are preserved; no old binary may revive the
-- removed product by writing another root, input, control or projection.
CREATE FUNCTION retired_product_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Retired product data is read-only; use the Session owner'
    USING ERRCODE = '55000';
END;
$$;

DO $$
DECLARE retired_table text;
BEGIN
  FOREACH retired_table IN ARRAY ARRAY[
    'assistant_drafts', 'assistant_submissions', 'assistant_sessions',
    'assistant_inputs', 'assistant_activities', 'assistant_events',
    'assistant_interactions', 'assistant_goals', 'assistant_controls', 'assistant_artifacts'
  ] LOOP
    EXECUTE format('CREATE TRIGGER retired_product_write_guard BEFORE INSERT OR UPDATE OR DELETE ON %I
      FOR EACH ROW EXECUTE FUNCTION retired_product_write_guard()', retired_table);
  END LOOP;
END;
$$;
