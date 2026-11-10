CREATE TABLE store_legacy_migrations (
 id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
 item_id TEXT NOT NULL REFERENCES store_items(id), source_identity TEXT NOT NULL,
 source_key TEXT NOT NULL, cutoff TEXT NOT NULL, facts_json TEXT NOT NULL,
 phase TEXT NOT NULL CHECK(phase IN ('none','retained','managed')),
 managed_installation_id TEXT, managed_control_revision INTEGER,
 UNIQUE(owner_kind,owner_id,item_id)
);
CREATE TABLE store_legacy_migration_events (
 id TEXT PRIMARY KEY, migration_id TEXT NOT NULL REFERENCES store_legacy_migrations(id),
 phase TEXT NOT NULL, installation_id TEXT, control_revision INTEGER, created_at TEXT NOT NULL
);
CREATE FUNCTION store_guard_legacy_inventory() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR NEW.id<>OLD.id OR NEW.owner_kind<>OLD.owner_kind OR NEW.owner_id<>OLD.owner_id
 OR NEW.item_id<>OLD.item_id OR NEW.source_identity<>OLD.source_identity OR NEW.source_key<>OLD.source_key
 OR NEW.cutoff<>OLD.cutoff OR NEW.facts_json<>OLD.facts_json OR (OLD.phase='managed' AND NEW.phase<>'managed')
 THEN RAISE EXCEPTION 'app_store_history_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER store_legacy_inventory_immutable BEFORE UPDATE OR DELETE ON store_legacy_migrations
 FOR EACH ROW EXECUTE FUNCTION store_guard_legacy_inventory();
CREATE TRIGGER store_legacy_events_immutable BEFORE UPDATE OR DELETE ON store_legacy_migration_events
 FOR EACH ROW EXECUTE FUNCTION store_reject_history_change();
