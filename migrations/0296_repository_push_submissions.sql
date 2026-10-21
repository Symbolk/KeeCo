CREATE TABLE repository_push_submissions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES identity_accounts(id),
  connection_id TEXT NOT NULL,
  command_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  record TEXT NOT NULL,
  UNIQUE (account_id, connection_id, command_key)
);
