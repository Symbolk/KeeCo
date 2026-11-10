-- P12/B02: durable configuration-asset bytes. plugin_configuration_revisions
-- (0146) persists only the asset digest — enable resolution, startup remount
-- and reconcile need the sealed bytes back, and until now there was no
-- durable byte source, so the reconcile pass was skipped rather than faked.
-- One row per (installation, digest), written whenever a revision is sealed;
-- immutability is by digest — the application refuses a rewrite under an
-- already-sealed digest with different bytes.
--
-- Written during development; NOT executed against any real database until
-- the unified verification phase (§0.2, §13.3.8). Revisions sealed before
-- this table have no byte row: readers report the asset as unavailable
-- instead of resealing a different configuration under the recorded digest.

CREATE TABLE IF NOT EXISTS plugin_configuration_assets (
  installation_id TEXT NOT NULL,
  asset_digest TEXT NOT NULL,
  content TEXT NOT NULL,
  byte_length INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (installation_id, asset_digest)
);
