-- Explicit operator-run retention for tlaic-prod. No usage/fee/quota writes.
-- Cutoff is Shanghai midnight. Keep unresolved billing evidence regardless
-- of age, and never cascade-delete a payload observed/created after cutoff.
\set ON_ERROR_STOP on
SET application_name = 'keeco-trace-retention-20261011';
SET lock_timeout = '2s';
SET statement_timeout = '60s';
DO $$ BEGIN
  IF current_database() <> 'tongminglaic' THEN RAISE EXCEPTION 'Unexpected database'; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid IN ('public.gateway_request_traces'::regclass,'public.gateway_trace_llm_payloads'::regclass) AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Unexpected trace trigger';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE contype='f' AND confrelid IN ('public.gateway_request_traces'::regclass,'public.gateway_trace_llm_payloads'::regclass)
    AND NOT (conrelid='public.gateway_trace_llm_payloads'::regclass AND confrelid='public.gateway_request_traces'::regclass AND confdeltype='c')) THEN
    RAISE EXCEPTION 'Unexpected inbound trace dependency';
  END IF;
END $$;
SELECT pg_advisory_lock(hashtext('keeco-production-trace-retention'));
CREATE SCHEMA IF NOT EXISTS keeco_trace_retention_20261011;
CREATE TABLE IF NOT EXISTS keeco_trace_retention_20261011.queue (request_id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS keeco_trace_retention_20261011.progress (
  name text PRIMARY KEY, examined bigint NOT NULL DEFAULT 0,
  traces_deleted bigint NOT NULL DEFAULT 0, payloads_deleted bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO keeco_trace_retention_20261011.progress(name) VALUES ('before-october') ON CONFLICT DO NOTHING;
INSERT INTO keeco_trace_retention_20261011.queue
SELECT t.request_id FROM public.gateway_request_traces t
WHERE t.created_at < timestamptz '2026-10-01 00:00:00+08'
  AND t.completed_at < timestamptz '2026-10-01 00:00:00+08'
  AND NOT EXISTS (SELECT 1 FROM public.gateway_reconciliation_tasks r WHERE r.tenant_id=t.tenant_id AND r.request_id=t.request_id AND r.status<>'completed')
  AND NOT EXISTS (SELECT 1 FROM public.usage_delivery_failures d WHERE d.tenant_id=t.tenant_id AND d.request_id=t.request_id AND d.status<>'delivered')
  AND ((COALESCE(t.total_tokens,0)=0 AND COALESCE(t.cost_cents,0)=0)
    OR EXISTS (SELECT 1 FROM public.model_usage_events u WHERE u.tenant_id=t.tenant_id AND u.request_id=t.request_id AND u.billing_status='priced' AND u.event_status='recorded'))
ON CONFLICT DO NOTHING;

CREATE OR REPLACE PROCEDURE keeco_trace_retention_20261011.run(batch_size integer, max_batches integer)
LANGUAGE plpgsql AS $$
DECLARE ids text[]; eligible text[]; n bigint; p bigint; batch integer := 0;
BEGIN
  IF batch_size<1 OR batch_size>100 OR max_batches<1 THEN RAISE EXCEPTION 'Invalid batch size'; END IF;
  LOOP
    SELECT array_agg(request_id) INTO ids FROM (SELECT request_id FROM keeco_trace_retention_20261011.queue ORDER BY request_id LIMIT batch_size) q;
    EXIT WHEN ids IS NULL OR batch>=max_batches;
    -- Recheck financial exceptions just before touching evidence. The trace
    -- row lock also prevents concurrent late payload ingestion through its FK.
    SELECT array_agg(request_id) INTO eligible FROM (
      SELECT t.request_id FROM public.gateway_request_traces t WHERE t.request_id=ANY(ids)
      AND t.created_at < timestamptz '2026-10-01 00:00:00+08'
      AND t.completed_at < timestamptz '2026-10-01 00:00:00+08'
      AND NOT EXISTS (SELECT 1 FROM public.gateway_reconciliation_tasks r WHERE r.tenant_id=t.tenant_id AND r.request_id=t.request_id AND r.status<>'completed')
      AND NOT EXISTS (SELECT 1 FROM public.usage_delivery_failures d WHERE d.tenant_id=t.tenant_id AND d.request_id=t.request_id AND d.status<>'delivered')
      AND ((COALESCE(t.total_tokens,0)=0 AND COALESCE(t.cost_cents,0)=0)
        OR EXISTS (SELECT 1 FROM public.model_usage_events u WHERE u.tenant_id=t.tenant_id AND u.request_id=t.request_id AND u.billing_status='priced' AND u.event_status='recorded'))
      FOR UPDATE OF t
    ) approved;
    DELETE FROM public.gateway_trace_llm_payloads
    WHERE request_id=ANY(eligible) AND created_at < timestamptz '2026-10-01 00:00:00+08'
      AND observed_at < timestamptz '2026-10-01 00:00:00+08';
    GET DIAGNOSTICS p=ROW_COUNT;
    DELETE FROM public.gateway_request_traces t WHERE t.request_id=ANY(eligible)
      AND NOT EXISTS (SELECT 1 FROM public.gateway_trace_llm_payloads p WHERE p.request_id=t.request_id);
    GET DIAGNOSTICS n=ROW_COUNT;
    DELETE FROM keeco_trace_retention_20261011.queue WHERE request_id=ANY(ids);
    UPDATE keeco_trace_retention_20261011.progress SET examined=examined+cardinality(ids),traces_deleted=traces_deleted+n,payloads_deleted=payloads_deleted+p,updated_at=now() WHERE name='before-october';
    COMMIT;
    batch := batch+1;
    PERFORM pg_sleep(0.025);
  END LOOP;
END $$;
SELECT count(*) AS queued FROM keeco_trace_retention_20261011.queue;
-- Bounded canary only. Inspect evidence and disk before the long run.
CALL keeco_trace_retention_20261011.run(10,1);
TABLE keeco_trace_retention_20261011.progress;
