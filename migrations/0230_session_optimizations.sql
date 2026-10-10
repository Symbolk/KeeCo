CREATE TABLE session_optimizations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  session_id uuid NOT NULL,
  input_id uuid NOT NULL,
  body jsonb NOT NULL,
  cancel_requested boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,owner_user_id,session_id,input_id)
);
CREATE INDEX session_optimizations_session_idx ON session_optimizations(tenant_id,owner_user_id,session_id,created_at);

CREATE TABLE optimization_holdout_uses (
 tenant_id uuid NOT NULL, owner_user_id uuid NOT NULL, suite_digest text NOT NULL,
 job_id uuid NOT NULL REFERENCES session_optimizations(id), created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,owner_user_id,suite_digest)
);
