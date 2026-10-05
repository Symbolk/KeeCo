-- P06 entry plans: durable, immutable plan revisions drafted through the
-- legacy collaboration runtime channel (plan.draft / plan.get / plan.confirm).
-- A re-draft with an expected ref creates the next revision (supersedes chain);
-- plan.confirm binds exactly one outer run per revision, enforced by the
-- confirmed_run_id CAS in the store so retries stay idempotent.
CREATE TABLE collaboration_entry_plans (
  plan_id text NOT NULL,
  plan_revision integer NOT NULL,
  digest text NOT NULL,
  collaboration_id text NOT NULL REFERENCES collaborations (id),
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  request_key text NOT NULL,
  supersedes jsonb,
  content jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  confirmed_run_id text,
  confirmed_at timestamptz,
  PRIMARY KEY (plan_id, plan_revision)
);
-- Draft idempotency: a replayed requestKey returns the original revision.
CREATE UNIQUE INDEX collaboration_entry_plans_request_key_idx
  ON collaboration_entry_plans (collaboration_id, request_key);
