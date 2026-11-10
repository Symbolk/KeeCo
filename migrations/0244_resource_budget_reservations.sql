-- Provider resource admission is independent of RPM counters and usage receipts.
CREATE TABLE resource_budget_reservations (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL,
  bucket text NOT NULL,
  request_id text,
  amount bigint NOT NULL CHECK(amount > 0),
  actual bigint CHECK(actual >= 0),
  window_ms bigint NOT NULL CHECK(window_ms > 0),
  settled boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL
);
CREATE INDEX resource_budget_reservations_active ON resource_budget_reservations(tenant_id,bucket,expires_at);
CREATE INDEX resource_budget_reservations_expiry ON resource_budget_reservations(expires_at);
CREATE INDEX IF NOT EXISTS artifacts_digest_live ON artifacts(digest) WHERE status='available';
CREATE INDEX IF NOT EXISTS artifacts_interrupted ON artifacts(updated_at,id) WHERE status IN ('uploading','verifying');
