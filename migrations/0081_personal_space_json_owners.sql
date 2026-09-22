-- JSON-owned records also need the durable deletion barrier.
CREATE FUNCTION reject_purged_json_owner_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_tenant text;
BEGIN
  IF TG_TABLE_NAME = 'usage_outbox' THEN
    owner_tenant := NEW.event->>'tenantId';
  ELSE
    owner_tenant := NEW.facts->'scope'->>0;
  END IF;
  IF EXISTS (SELECT 1 FROM personal_space_deletions WHERE target_tenant_id=owner_tenant) THEN
    RAISE EXCEPTION 'Personal space has been deleted' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER reject_purged_json_owner_write BEFORE INSERT OR UPDATE ON usage_outbox FOR EACH ROW EXECUTE FUNCTION reject_purged_json_owner_write();
CREATE TRIGGER reject_purged_json_owner_write BEFORE INSERT OR UPDATE ON mcp_intents FOR EACH ROW EXECUTE FUNCTION reject_purged_json_owner_write();
