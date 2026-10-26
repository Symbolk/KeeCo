CREATE TABLE account_model_routing (
  account_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, settings TEXT NOT NULL
);
CREATE TABLE model_routing_receipts (
  account_id TEXT NOT NULL, command_key TEXT NOT NULL, facts TEXT NOT NULL,
  created_at TEXT NOT NULL, PRIMARY KEY(account_id,command_key)
);
