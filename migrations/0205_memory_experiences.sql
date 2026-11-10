-- Derived experience is account-owned. Evidence remains in its original ledger.
CREATE TABLE memory_experience_heads (
  owner_account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  data jsonb NOT NULL,
  PRIMARY KEY (owner_account_id, id),
  CHECK (data->>'id'=id AND data->>'ownerId'=owner_account_id),
  CHECK (data->>'namespace'='personal' AND data->>'kind'='experience'),
  CHECK (data->>'status' IN ('candidate','active','revoked'))
);
CREATE TABLE memory_experience_versions (
  owner_account_id text NOT NULL,
  id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  data jsonb NOT NULL,
  PRIMARY KEY (owner_account_id,id,revision),
  FOREIGN KEY (owner_account_id,id) REFERENCES memory_experience_heads(owner_account_id,id) ON DELETE CASCADE
);
-- No replay copy of source references or derived text survives forgetting.
CREATE TABLE memory_experience_commands (
  owner_account_id text NOT NULL,
  command_id text NOT NULL,
  digest text NOT NULL,
  record_id text NOT NULL,
  revision integer NOT NULL,
  PRIMARY KEY (owner_account_id,command_id),
  FOREIGN KEY (owner_account_id,record_id) REFERENCES memory_experience_heads(owner_account_id,id) ON DELETE CASCADE
);
