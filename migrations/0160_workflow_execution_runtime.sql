-- 0160: workflow execution runtime claims (P14/F06).
--
-- workflow_executions rows become real runtime work items instead of
-- tracked-pending markers:
--   input                sealed trigger payload (debug + production admissions
--                         must persist what they admit; previously required
--                         then discarded)
--   agent_run_id         the single authoritative agent-runtime ledger run
--                         created for this execution ('' = not yet claimed)
--   claimed_at/claimed_by CAS claim facts for the drain scan (a repeated scan
--                         can never create a second run: claim is
--                         status='pending' AND agent_run_id='' guarded)
--   output/output_digest sealed terminal result (only written from the
--                         ledger run's terminal receipt, never composed by
--                         the adapter)
--   cancel_requested_at  idempotent cancel marker; wires to ledger cancel and
--                         projects 'cancelling' until the run converges
--
-- No historical SQL is modified; all additions are nullable or defaulted.

ALTER TABLE workflow_executions
  ADD COLUMN IF NOT EXISTS input jsonb,
  ADD COLUMN IF NOT EXISTS agent_run_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS claimed_by text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS output jsonb,
  ADD COLUMN IF NOT EXISTS output_digest text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz,
  -- Delivery idempotency (client TriggerWorkflowExecutionRequest.deliveryKey):
  -- one admitted execution per key per tenant; '' = no dedup requested.
  ADD COLUMN IF NOT EXISTS delivery_key text NOT NULL DEFAULT '';

-- A repeated delivery converges to the SAME execution row instead of a
-- second run (claim + `workflow:{executionId}` key stay single-run).
CREATE UNIQUE INDEX IF NOT EXISTS workflow_executions_delivery_key_uidx
  ON workflow_executions (tenant_id, delivery_key)
  WHERE delivery_key <> '';

-- Drain scan: unclaimed pending work only. The claim UPDATE itself re-checks
-- the predicate (CAS), so the index is a scan accelerator, not the guard.
CREATE INDEX IF NOT EXISTS workflow_executions_claim_scan_idx
  ON workflow_executions (tenant_id, created_at)
  WHERE status = 'pending' AND agent_run_id = '';

-- Terminal reconciliation + observation lookups by ledger run id.
CREATE INDEX IF NOT EXISTS workflow_executions_agent_run_idx
  ON workflow_executions (agent_run_id)
  WHERE agent_run_id <> '';
