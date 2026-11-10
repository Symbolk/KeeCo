-- Forward migration: model catalog import batch/checkpoint ledger.
-- Integrated after M01b independent acceptance including two real PG scenarios.
-- Checkpoints are transactional; failed batches retry as a whole.

CREATE TABLE IF NOT EXISTS model_catalog_import_batches (
  id text PRIMARY KEY,
  source_schema text NOT NULL,
  target_schema text NOT NULL,
  transform_version text NOT NULL,
  snapshot_digest text NOT NULL,
  plan_digest text NOT NULL,
  status text NOT NULL,
  source_counts jsonb NOT NULL,
  selected_counts jsonb NOT NULL,
  written_counts jsonb NOT NULL,
  verified_counts jsonb NOT NULL,
  owner_marker text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS model_catalog_import_checkpoints (
  batch_id text NOT NULL REFERENCES model_catalog_import_batches(id) ON DELETE CASCADE,
  table_name text NOT NULL,
  last_id text,
  written integer NOT NULL,
  status text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, table_name)
);
