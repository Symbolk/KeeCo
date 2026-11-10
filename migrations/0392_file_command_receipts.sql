-- Same command identity and replay contract as the personal-local file catalog.
CREATE TABLE file_command_receipts (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  command_id text NOT NULL CHECK (length(command_id) BETWEEN 1 AND 200),
  fingerprint text NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (tenant_id, owner_user_id, command_id)
);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON file_command_receipts
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
