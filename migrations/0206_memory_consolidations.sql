-- No raw task text or generated draft is stored in the work queue.
CREATE TABLE memory_consolidations (
  id text PRIMARY KEY,
  owner_account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  input jsonb NOT NULL,
  input_digest text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','running','completed','failed','canceled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  attempt_limit integer NOT NULL CHECK (attempt_limit BETWEEN 1 AND 1000),
  generation integer NOT NULL DEFAULT 0 CHECK (generation >= 0),
  lease_until timestamptz,
  next_attempt_at timestamptz NOT NULL,
  last_error text CHECK (last_error IN ('source_unavailable','provider_failed','budget_exceeded','invalid_output','attempts_exhausted')),
  results jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CHECK ((status='running')=(lease_until IS NOT NULL))
);
CREATE INDEX memory_consolidations_due ON memory_consolidations(next_attempt_at,id)
  WHERE status IN ('queued','running');
CREATE INDEX memory_consolidations_owner ON memory_consolidations(owner_account_id,id);
CREATE INDEX memory_consolidations_expired ON memory_consolidations(lease_until)
  WHERE status='running';
