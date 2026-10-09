ALTER TABLE memory_consolidations ADD CONSTRAINT memory_consolidations_job_owner UNIQUE(id,owner_account_id);
CREATE TABLE memory_consolidation_attempts (
  job_id text NOT NULL,
  owner_account_id text NOT NULL,
  generation integer NOT NULL CHECK (generation > 0),
  status text NOT NULL CHECK (status IN ('running','completed','failed','expired','canceled')),
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  report jsonb,
  PRIMARY KEY(job_id,generation),
  FOREIGN KEY(job_id,owner_account_id) REFERENCES memory_consolidations(id,owner_account_id) ON DELETE CASCADE
);
