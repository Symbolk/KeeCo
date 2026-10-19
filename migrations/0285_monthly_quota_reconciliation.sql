ALTER TABLE monthly_quota_reservations
  ADD COLUMN dispatch_state text NOT NULL DEFAULT 'untracked' CHECK (dispatch_state IN ('untracked','prepared','dispatched')),
  ADD COLUMN reconciliation_context jsonb,
  ADD COLUMN upstream_request_id text,
  ADD COLUMN recovery_receipt jsonb,
  ADD COLUMN reconciliation_state text NOT NULL DEFAULT 'pending' CHECK (reconciliation_state IN ('pending','retry','manual','done')),
  ADD COLUMN reconciliation_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN reconciliation_next_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
  ADD COLUMN reconciliation_lease text,
  ADD COLUMN reconciliation_lease_until timestamptz,
  ADD COLUMN reconciliation_error text,
  ADD COLUMN reconciled_at timestamptz;

CREATE INDEX monthly_quota_reconciliation_due ON monthly_quota_reservations(reconciliation_next_at,id)
  WHERE state IN ('reserved','uncertain') AND reconciliation_state IN ('pending','retry');
