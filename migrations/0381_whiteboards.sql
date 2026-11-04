-- Web whiteboards belong to existing authoritative accounts.
-- Device-local whiteboards remain in the trusted host's SQLite store.
CREATE TABLE whiteboards (
  id UUID PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES identity_accounts(id),
  title TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL,
  body JSONB NOT NULL,
  CHECK ((body->>'id' = id::text) IS TRUE),
  CHECK ((body->>'ownerId' = account_id) IS TRUE),
  CHECK (((body->>'version')::integer = version) IS TRUE)
);
CREATE INDEX whiteboards_account_updated ON whiteboards(account_id, updated_at DESC, id DESC);
