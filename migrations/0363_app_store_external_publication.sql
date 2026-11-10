-- Durable external package intake, encrypted artifact references and scanner workflow.
CREATE TABLE store_external_partitions(owner_kind TEXT NOT NULL,owner_id TEXT NOT NULL,partition_id TEXT NOT NULL UNIQUE,PRIMARY KEY(owner_kind,owner_id));

CREATE TABLE store_external_lineages(id TEXT PRIMARY KEY,owner_kind TEXT NOT NULL,owner_id TEXT NOT NULL,original_scope_json TEXT NOT NULL,FOREIGN KEY(owner_kind,owner_id) REFERENCES store_external_partitions(owner_kind,owner_id));

CREATE TABLE store_external_jobs(id TEXT PRIMARY KEY,source_id TEXT NOT NULL REFERENCES store_external_lineages(id),owner_kind TEXT NOT NULL,owner_id TEXT NOT NULL,idempotency_key TEXT NOT NULL,input_digest TEXT NOT NULL,definition_json TEXT NOT NULL,state_json TEXT NOT NULL,generation INTEGER NOT NULL,status TEXT NOT NULL,lease_until BIGINT,attempt_id TEXT,revoked_at TEXT,UNIQUE(owner_kind,owner_id,idempotency_key));

CREATE TABLE store_external_files(job_id TEXT NOT NULL REFERENCES store_external_jobs(id),path TEXT NOT NULL,digest TEXT NOT NULL,size_bytes BIGINT NOT NULL,upload_key TEXT NOT NULL,PRIMARY KEY(job_id,path));

CREATE INDEX store_external_files_digest ON store_external_files(digest);

CREATE TABLE store_external_uploads(id TEXT PRIMARY KEY,job_id TEXT NOT NULL,path TEXT NOT NULL,digest TEXT NOT NULL,definition_json TEXT NOT NULL,FOREIGN KEY(job_id,path) REFERENCES store_external_files(job_id,path));

CREATE TABLE store_external_artifacts(job_id TEXT NOT NULL,path TEXT NOT NULL,artifact_id TEXT NOT NULL,upload_id TEXT NOT NULL UNIQUE REFERENCES store_external_uploads(id),PRIMARY KEY(job_id,path),FOREIGN KEY(job_id,path) REFERENCES store_external_files(job_id,path));

CREATE TABLE store_external_attempts(id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES store_external_jobs(id),generation INTEGER NOT NULL,definition_json TEXT NOT NULL,UNIQUE(job_id,generation));

CREATE TABLE store_external_scan_receipts(attempt_id TEXT PRIMARY KEY REFERENCES store_external_attempts(id),job_id TEXT NOT NULL REFERENCES store_external_jobs(id),receipt_json TEXT NOT NULL);

CREATE INDEX store_external_jobs_work ON store_external_jobs(status,lease_until);

CREATE FUNCTION store_external_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'app_store_source_immutable'; END $$;
CREATE TRIGGER store_external_partitions_immutable BEFORE UPDATE OR DELETE ON store_external_partitions FOR EACH ROW EXECUTE FUNCTION store_external_immutable();
CREATE TRIGGER store_external_lineages_immutable BEFORE UPDATE OR DELETE ON store_external_lineages FOR EACH ROW EXECUTE FUNCTION store_external_immutable();
CREATE TRIGGER store_external_files_immutable BEFORE UPDATE OR DELETE ON store_external_files FOR EACH ROW EXECUTE FUNCTION store_external_immutable();
CREATE TRIGGER store_external_uploads_immutable BEFORE UPDATE OR DELETE ON store_external_uploads FOR EACH ROW EXECUTE FUNCTION store_external_immutable();
CREATE TRIGGER store_external_artifacts_immutable BEFORE UPDATE OR DELETE ON store_external_artifacts FOR EACH ROW EXECUTE FUNCTION store_external_immutable();
CREATE TRIGGER store_external_attempts_immutable BEFORE UPDATE OR DELETE ON store_external_attempts FOR EACH ROW EXECUTE FUNCTION store_external_immutable();
CREATE TRIGGER store_external_scan_receipts_immutable BEFORE UPDATE OR DELETE ON store_external_scan_receipts FOR EACH ROW EXECUTE FUNCTION store_external_immutable();
CREATE TRIGGER store_external_job_definition_immutable BEFORE UPDATE OF id,source_id,owner_kind,owner_id,idempotency_key,input_digest,definition_json ON store_external_jobs FOR EACH ROW EXECUTE FUNCTION store_external_immutable();
CREATE TRIGGER store_external_job_immutable_delete BEFORE DELETE ON store_external_jobs FOR EACH ROW EXECUTE FUNCTION store_external_immutable();

CREATE TABLE store_external_authorizations(id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES store_external_jobs(id),proof_json TEXT NOT NULL);
CREATE TRIGGER store_external_authorizations_immutable BEFORE UPDATE OR DELETE ON store_external_authorizations FOR EACH ROW EXECUTE FUNCTION store_external_immutable();
