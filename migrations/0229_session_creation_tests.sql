-- Owner-scoped candidate execution evidence; not a published Skill revision.
CREATE TABLE session_creation_tests (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  session_id text NOT NULL,
  operation_key text NOT NULL,
  request_digest text NOT NULL,
  evidence jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (tenant_id, owner_user_id, session_id, operation_key)
);

