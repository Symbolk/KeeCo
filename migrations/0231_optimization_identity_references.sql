-- Identity owners use text keys, including accounts imported before UUID v7.
-- Preserve these authoritative references verbatim; new optimization job IDs
-- remain UUIDs allocated by @keeco/ids. This does not create legacy identities.
ALTER TABLE session_optimizations
  ALTER COLUMN tenant_id TYPE text USING tenant_id::text,
  ALTER COLUMN owner_user_id TYPE text USING owner_user_id::text;

ALTER TABLE optimization_holdout_uses
  ALTER COLUMN tenant_id TYPE text USING tenant_id::text,
  ALTER COLUMN owner_user_id TYPE text USING owner_user_id::text;
