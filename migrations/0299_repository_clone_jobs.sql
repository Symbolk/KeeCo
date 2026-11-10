-- Clone requests are durable before download; an expired owner is never automatically replayed.
CREATE TABLE repository_clone_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES identity_tenants(id),
  user_id TEXT NOT NULL REFERENCES identity_users(id),
  account_id TEXT NOT NULL REFERENCES identity_accounts(id),
  connection_id TEXT NOT NULL,
  project_id TEXT NOT NULL UNIQUE,
  command_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  record TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  lease_expires_at TIMESTAMPTZ NOT NULL,
  cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
  terminal BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (tenant_id,user_id,command_key)
);
CREATE INDEX repository_clone_jobs_owner ON repository_clone_jobs(account_id,id DESC);
CREATE INDEX repository_clone_jobs_expiry ON repository_clone_jobs(lease_expires_at) WHERE NOT terminal;
