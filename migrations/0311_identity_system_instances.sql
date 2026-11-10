CREATE TABLE identity_system_instances (
  id TEXT PRIMARY KEY,
  slot TEXT NOT NULL UNIQUE CHECK (slot='local')
);
