CREATE TABLE quota_rate_windows (
  tenant_id text NOT NULL,
  bucket text NOT NULL,
  window_ms bigint NOT NULL,
  window_start bigint NOT NULL,
  consumed bigint NOT NULL,
  PRIMARY KEY (tenant_id, bucket, window_ms)
);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON quota_rate_windows FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
