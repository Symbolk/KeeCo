-- Personal tasks belong to the unified account, independent of memberships.
CREATE TABLE personal_todos (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  account_id text NOT NULL REFERENCES identity_accounts(id),
  title text NOT NULL,
  completed integer NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  revision integer NOT NULL DEFAULT 1,
  command_key text NOT NULL,
  initial_title text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  UNIQUE (account_id, command_key)
);
CREATE INDEX personal_todos_account_page ON personal_todos (account_id, id DESC);
