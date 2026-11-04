-- Per-installation encrypted external application cache. Provider identities and
-- credentials remain in their existing authorities; resource names are hashed.
CREATE TABLE external_app_data_records (
  installation_id TEXT NOT NULL,
  partition_id TEXT NOT NULL,
  resource_hash TEXT NOT NULL,
  sealed_data TEXT NOT NULL,
  PRIMARY KEY (installation_id, partition_id, resource_hash)
);
