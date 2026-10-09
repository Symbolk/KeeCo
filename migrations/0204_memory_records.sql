-- Personal derived memory belongs to the independent account. Membership
-- changes neither transfer nor delete it. Raw Session/tool evidence stays in
-- its existing owners; these tables store explicit declarations and versions.
CREATE TABLE memory_record_heads (
  owner_account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  data jsonb NOT NULL,
  PRIMARY KEY (owner_account_id, id),
  CHECK (data->>'id'=id AND data->>'ownerId'=owner_account_id),
  CHECK (data->>'namespace'='personal' AND data->>'kind'='preference'),
  CHECK (data->>'status' IN ('active','revoked'))
);

CREATE TABLE memory_record_versions (
  owner_account_id text NOT NULL,
  id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  data jsonb NOT NULL,
  PRIMARY KEY (owner_account_id,id,revision),
  FOREIGN KEY (owner_account_id,id) REFERENCES memory_record_heads(owner_account_id,id) ON DELETE CASCADE
);

-- No replay cache of plaintext: a command retains only its fingerprint and
-- resulting revision. Forgetting erases all version bodies, including old ones.
CREATE TABLE memory_record_commands (
  owner_account_id text NOT NULL,
  command_id text NOT NULL,
  digest text NOT NULL,
  record_id text NOT NULL,
  revision integer NOT NULL,
  PRIMARY KEY (owner_account_id,command_id),
  FOREIGN KEY (owner_account_id,record_id) REFERENCES memory_record_heads(owner_account_id,id) ON DELETE CASCADE
);
