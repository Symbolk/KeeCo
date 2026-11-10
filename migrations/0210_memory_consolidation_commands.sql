-- Exact command receipts prevent an uncertain HTTP response from granting another retry budget.
CREATE TABLE memory_consolidation_commands (
  owner_account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  command_id text NOT NULL,
  digest text NOT NULL,
  job_id text NOT NULL REFERENCES memory_consolidations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (owner_account_id, command_id)
);
