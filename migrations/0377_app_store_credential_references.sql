-- Immutable, non-secret references to original credential authority.

CREATE TABLE store_credential_references (id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL, scope TEXT NOT NULL CHECK(scope IN ('connection','provider-app')),
  record_id TEXT NOT NULL, authority_kind TEXT NOT NULL, authority_id TEXT NOT NULL,
  item_id TEXT NOT NULL, configuration_key TEXT NOT NULL, created_at TEXT NOT NULL,
  revoked_at TEXT, CHECK(scope=authority_kind AND record_id=authority_id));
CREATE UNIQUE INDEX store_credential_references_active ON store_credential_references
  (owner_kind,owner_id,tenant_id,scope,record_id,authority_kind,authority_id,item_id,configuration_key)
  WHERE revoked_at IS NULL;
CREATE FUNCTION store_credential_references_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'credential_reference_immutable'; END IF;
  IF OLD.id<>NEW.id OR OLD.owner_kind<>NEW.owner_kind OR OLD.owner_id<>NEW.owner_id OR OLD.tenant_id<>NEW.tenant_id OR OLD.scope<>NEW.scope OR OLD.record_id<>NEW.record_id OR OLD.authority_kind<>NEW.authority_kind OR OLD.authority_id<>NEW.authority_id OR OLD.item_id<>NEW.item_id OR OLD.configuration_key<>NEW.configuration_key OR OLD.created_at<>NEW.created_at OR NEW.revoked_at IS NULL OR (OLD.revoked_at IS NOT NULL AND OLD.revoked_at<>NEW.revoked_at)
    THEN RAISE EXCEPTION 'credential_reference_immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER store_credential_references_immutable BEFORE UPDATE OR DELETE ON store_credential_references
  FOR EACH ROW EXECUTE FUNCTION store_credential_references_immutable();
