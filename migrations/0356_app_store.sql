-- App Store owns catalog and installation authority. No legacy data backfill.
-- Uses the migration runner current schema; never assumes the daily keeco schema.
CREATE TABLE store_items (
    id TEXT PRIMARY KEY,
    owner_kind TEXT NOT NULL CHECK(owner_kind IN ('local-owner','account','enterprise')),
    owner_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('system-app','external-app','agent','skill','workflow','model','plugin')),
    name TEXT NOT NULL, summary TEXT NOT NULL, publisher_name TEXT NOT NULL,
    visibility TEXT NOT NULL CHECK(visibility IN ('public','owner')),
    created_at TEXT NOT NULL
  );

CREATE INDEX store_items_owner ON store_items(owner_kind,owner_id,kind);

CREATE TABLE store_versions (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES store_items(id),
    label TEXT NOT NULL, artifact_digest TEXT NOT NULL, manifest_json TEXT NOT NULL,
    created_at TEXT NOT NULL, published_at TEXT, revoked_at TEXT,
    UNIQUE(item_id,label), UNIQUE(item_id,id)
  );

CREATE TABLE store_item_heads (
    item_id TEXT PRIMARY KEY REFERENCES store_items(id),
    version_id TEXT, revision INTEGER NOT NULL CHECK(revision>=0),
    FOREIGN KEY(item_id,version_id) REFERENCES store_versions(item_id,id)
  );

CREATE TABLE store_install_plans (
    id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
    item_id TEXT NOT NULL REFERENCES store_items(id), record_json TEXT NOT NULL
  );

CREATE TABLE store_installations (
    id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
    item_id TEXT NOT NULL REFERENCES store_items(id), control_revision INTEGER NOT NULL CHECK(control_revision>0),
    operation_id TEXT NOT NULL, record_json TEXT NOT NULL,
    UNIQUE(owner_kind,owner_id,item_id)
  );

CREATE TABLE store_install_operations (
    id TEXT PRIMARY KEY, installation_id TEXT NOT NULL REFERENCES store_installations(id),
    owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
    plan_id TEXT REFERENCES store_install_plans(id),
    phase TEXT NOT NULL CHECK(phase IN ('pending','preparing','succeeded','failed','superseded')),
    control_revision INTEGER NOT NULL CHECK(control_revision>0), attempt INTEGER NOT NULL CHECK(attempt>=0),
    lease_until TEXT, record_json TEXT NOT NULL, event_id TEXT NOT NULL
  );

CREATE INDEX store_install_work ON store_install_operations(phase,lease_until);

CREATE TABLE store_install_operation_events (
    id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES store_install_operations(id),
    record_json TEXT NOT NULL
  );

CREATE TABLE store_install_receipts (
    operation_id TEXT NOT NULL REFERENCES store_install_operations(id), attempt INTEGER NOT NULL,
    evidence_json TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(operation_id,attempt)
  );

CREATE TABLE store_install_revisions (
    id TEXT PRIMARY KEY, installation_id TEXT NOT NULL REFERENCES store_installations(id),
    plan_id TEXT NOT NULL REFERENCES store_install_plans(id), record_json TEXT NOT NULL
  );

CREATE TABLE store_install_commands (
    owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, idempotency_key TEXT NOT NULL,
    input_digest TEXT NOT NULL, operation_id TEXT NOT NULL REFERENCES store_install_operations(id), result_json TEXT NOT NULL,
    PRIMARY KEY(owner_kind,owner_id,idempotency_key)
  );

CREATE FUNCTION store_reject_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'app_store_history_immutable';
END $$;

CREATE FUNCTION store_guard_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id,NEW.item_id,NEW.label,NEW.artifact_digest,NEW.manifest_json,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.item_id,OLD.label,OLD.artifact_digest,OLD.manifest_json,OLD.created_at) THEN
    RAISE EXCEPTION 'app_store_version_immutable';
  END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'app_store_version_revoked';
  END IF;
  IF OLD.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at THEN
    RAISE EXCEPTION 'app_store_version_immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER store_version_guard BEFORE UPDATE ON store_versions
  FOR EACH ROW EXECUTE FUNCTION store_guard_version();
CREATE TRIGGER store_version_retained BEFORE DELETE ON store_versions
  FOR EACH ROW EXECUTE FUNCTION store_reject_history_change();

CREATE FUNCTION store_record_operation_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO store_install_operation_events(id,operation_id,record_json)
    VALUES(NEW.event_id,NEW.id,NEW.record_json);
  RETURN NEW;
END $$;
CREATE TRIGGER store_install_operation_event AFTER INSERT OR UPDATE ON store_install_operations
  FOR EACH ROW EXECUTE FUNCTION store_record_operation_event();

CREATE TRIGGER store_install_plans_immutable BEFORE UPDATE OR DELETE ON store_install_plans
  FOR EACH ROW EXECUTE FUNCTION store_reject_history_change();

CREATE TRIGGER store_install_revisions_immutable BEFORE UPDATE OR DELETE ON store_install_revisions
  FOR EACH ROW EXECUTE FUNCTION store_reject_history_change();

CREATE TRIGGER store_install_commands_immutable BEFORE UPDATE OR DELETE ON store_install_commands
  FOR EACH ROW EXECUTE FUNCTION store_reject_history_change();

CREATE TRIGGER store_install_receipts_immutable BEFORE UPDATE OR DELETE ON store_install_receipts
  FOR EACH ROW EXECUTE FUNCTION store_reject_history_change();

CREATE TRIGGER store_install_operation_events_immutable BEFORE UPDATE OR DELETE ON store_install_operation_events
  FOR EACH ROW EXECUTE FUNCTION store_reject_history_change();
