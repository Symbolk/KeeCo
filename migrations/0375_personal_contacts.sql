CREATE TABLE personal_contacts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES identity_accounts(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  notes TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  command_key TEXT NOT NULL,
  initial_body TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(account_id, command_key)
);
CREATE INDEX personal_contacts_account_page ON personal_contacts(account_id,id DESC);
