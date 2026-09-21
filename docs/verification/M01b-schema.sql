-- M01b candidate ledger for isolated model-catalog import batches.
-- Codex numbers this into migrations/; do not apply it from this path.
-- The four catalog tables remain migrations/0006_model_catalog.sql.
-- Rehearsal creates these objects only inside an owned target schema.
-- Checkpoints are intra-transaction markers; recovery after ROLLBACK is a full retry.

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
