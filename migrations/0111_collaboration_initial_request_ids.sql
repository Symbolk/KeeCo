-- A request key is an idempotency/business key, not the collaboration entity ID.
-- The unique digest retains first-turn replay without deriving a prefixed ID.
CREATE TABLE collaboration_initial_requests (
  request_digest text PRIMARY KEY,
  collaboration_id text NOT NULL UNIQUE REFERENCES collaborations(id),
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  owner_id text NOT NULL,
  created_at timestamptz NOT NULL
);
