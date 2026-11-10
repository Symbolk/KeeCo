-- Personal opt-in is versioned separately from derived records and execution jobs.
CREATE TABLE memory_consolidation_policies (
  owner_account_id text PRIMARY KEY REFERENCES identity_accounts(id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  data jsonb NOT NULL,
  CHECK (data->>'ownerId'=owner_account_id),
  CHECK ((data->>'revision')::bigint=revision)
);
CREATE TABLE memory_consolidation_policy_versions (
  owner_account_id text NOT NULL REFERENCES memory_consolidation_policies(owner_account_id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  data jsonb NOT NULL,
  PRIMARY KEY (owner_account_id,revision)
);
CREATE TABLE memory_consolidation_policy_commands (
  owner_account_id text NOT NULL REFERENCES memory_consolidation_policies(owner_account_id) ON DELETE CASCADE,
  command_id text NOT NULL,
  digest text NOT NULL,
  revision bigint NOT NULL,
  PRIMARY KEY (owner_account_id,command_id),
  FOREIGN KEY (owner_account_id,revision) REFERENCES memory_consolidation_policy_versions(owner_account_id,revision)
);
