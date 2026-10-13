-- Read-only aggregate proof before/after physical PostgreSQL reclamation.
-- No credential values or personal rows leave the database.
\set ON_ERROR_STOP on
SET statement_timeout='120s';
DO $$ BEGIN
  IF current_database()<>'tongminglaic' THEN RAISE EXCEPTION 'Unexpected database'; END IF;
  IF (SELECT md5(string_agg(md5(u::text),'' ORDER BY id)) FROM public.model_usage_events u WHERE created_at<'2026-10-01T00:00:00+08')<>'0441ce082dccd26afc010b134bd4bce7' THEN
    RAISE EXCEPTION 'Historical usage changed';
  END IF;
  IF (SELECT md5(string_agg(md5(q::text),'' ORDER BY id)) FROM public.monthly_quotas q WHERE month<'2026-09')<>'82432a2b08c56b16847ca579064b4fde' THEN
    RAISE EXCEPTION 'Historical balances changed';
  END IF;
END $$;
SELECT jsonb_build_object(
  'historical_usage_unchanged',true,
  'historical_balances_unchanged',true,
  'keys',(SELECT jsonb_build_object('count',count(*),'digest',md5(string_agg(md5(jsonb_build_array(id,token_hash,token_ciphertext)::text),'' ORDER BY id))) FROM public.gateway_api_keys),
  'users',(SELECT jsonb_build_object('count',count(*),'digest',md5(string_agg(md5(jsonb_build_array(id,password_hash)::text),'' ORDER BY id))) FROM public.users),
  'older_trace_exceptions',(SELECT count(*) FROM public.gateway_request_traces WHERE created_at<'2026-10-01T00:00:00+08'),
  'retained_october_traces',(SELECT count(*) FROM public.gateway_request_traces WHERE created_at>='2026-10-01T00:00:00+08'),
  'remaining_retention_queue',(SELECT count(*) FROM keeco_trace_retention_20261011.queue)
);
