-- G5: PostgreSQL twins for the account-merge ledger plus two additive CHECK
-- widenings. Landed by A01 from A02's spec and the ruling
-- .local/edge-cloud-agents/acceptance-evidence/2026-10-18/a01-ruling-a02-g4-g5.md.
-- packages/identity/src/account-merge-pg.ts reads and writes exactly these
-- columns; the deterministic receipt keys and the two widened vocabularies are
-- contract (the SQLite ledger already stores the same values).
--
-- Dependency facts already in the tree (do not re-create):
--   identity_accounts(id, status, created_at)                  0079:3-7
--   identity_account_sessions.authenticated_by                 0252:7-8
--   keeco_is_uuid_v7(text)                                     0112
--
-- CHECK widening is additive: no existing row is rewritten, `public` is
-- untouched, and the constraint names below are the names PostgreSQL generated
-- for the original inline column CHECKs (0079:5 and 0252:7-8), so the DROP/ADD
-- pair keeps the names stable for future migrations. No CHECK is widened for
-- statuses that were never stored; 'merged' and 'claim-import' are the twin
-- vocabulary of the SQLite ledger, not a mapping onto 'disabled'/'password'.

-- ---------------------------------------------------------------------------
-- 1. Merge plans (one row per proposed merge, retired accounts keep their row)
-- ---------------------------------------------------------------------------
CREATE TABLE identity_account_merge_plans (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  source_account_id text NOT NULL REFERENCES identity_accounts(id),
  target_account_id text NOT NULL REFERENCES identity_accounts(id),
  status text NOT NULL CHECK (status IN ('proposed','confirmed','executing','completed','cancelled')),
  note text,
  proposed_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  completed_at timestamptz,
  CONSTRAINT identity_account_merge_plans_distinct_accounts CHECK (source_account_id <> target_account_id)
);
CREATE INDEX identity_account_merge_plans_source
  ON identity_account_merge_plans(source_account_id, proposed_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Step receipts (idempotent replay: one row per (plan, step), status='done')
-- ---------------------------------------------------------------------------
CREATE TABLE identity_account_merge_receipts (
  plan_id text NOT NULL REFERENCES identity_account_merge_plans(id),
  step text NOT NULL CHECK (step IN ('history','retire-source','audit')),
  status text NOT NULL CHECK (status = 'done'),
  at timestamptz NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (plan_id, step)
);

-- ---------------------------------------------------------------------------
-- 3. Forward recovery history (old id -> surviving id, at most 16 hops)
-- ---------------------------------------------------------------------------
CREATE TABLE identity_account_id_history (
  old_account_id text PRIMARY KEY REFERENCES identity_accounts(id),
  new_account_id text NOT NULL REFERENCES identity_accounts(id),
  plan_id text NOT NULL REFERENCES identity_account_merge_plans(id),
  merged_at timestamptz NOT NULL,
  CONSTRAINT identity_account_id_history_no_self CHECK (old_account_id <> new_account_id)
);
CREATE INDEX identity_account_id_history_new ON identity_account_id_history(new_account_id);

-- ---------------------------------------------------------------------------
-- 4. Vocabulary widening (names = PostgreSQL's generated names for the inline
--    column CHECKs; see the header note)
-- ---------------------------------------------------------------------------
ALTER TABLE identity_accounts DROP CONSTRAINT identity_accounts_status_check;
ALTER TABLE identity_accounts ADD CONSTRAINT identity_accounts_status_check
  CHECK (status IN ('active','disabled','merged'));
ALTER TABLE identity_account_sessions DROP CONSTRAINT identity_account_sessions_authenticated_by_check;
ALTER TABLE identity_account_sessions ADD CONSTRAINT identity_account_sessions_authenticated_by_check
  CHECK (authenticated_by IN ('legacy','password','feishu','local-default','claim-import'));
