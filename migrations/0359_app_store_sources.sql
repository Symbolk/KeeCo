-- Source mappings extend the existing catalog; no parallel editable registry.
CREATE TABLE store_source_items (
  owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, source_identity TEXT NOT NULL, source_key TEXT NOT NULL,
  item_id TEXT NOT NULL UNIQUE REFERENCES store_items(id),
  PRIMARY KEY(owner_kind,owner_id,source_identity,source_key)
);
CREATE TABLE store_source_revisions (
  item_id TEXT NOT NULL REFERENCES store_source_items(item_id), source_revision TEXT NOT NULL,
  version_id TEXT NOT NULL UNIQUE, definition_json TEXT NOT NULL,
  PRIMARY KEY(item_id,source_revision), FOREIGN KEY(item_id,version_id) REFERENCES store_versions(item_id,id)
);
CREATE FUNCTION store_source_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'app_store_source_immutable'; END;
$$;
CREATE TRIGGER store_source_item_immutable BEFORE UPDATE ON store_source_items FOR EACH ROW EXECUTE FUNCTION store_source_immutable();
CREATE TRIGGER store_source_revision_immutable BEFORE UPDATE ON store_source_revisions FOR EACH ROW EXECUTE FUNCTION store_source_immutable();
