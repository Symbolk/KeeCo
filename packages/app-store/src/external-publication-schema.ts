import type { SqliteStatement } from '@keeco/storage';

/** Producer workflow metadata only; all bytes remain in ArtifactService. */
export const externalPublicationSchema: SqliteStatement[] = [
  {
    sql: `CREATE TABLE store_external_partitions(owner_kind TEXT NOT NULL,owner_id TEXT NOT NULL,partition_id TEXT NOT NULL UNIQUE,PRIMARY KEY(owner_kind,owner_id))`
  },
  {
    sql: `CREATE TABLE store_external_lineages(id TEXT PRIMARY KEY,owner_kind TEXT NOT NULL,owner_id TEXT NOT NULL,original_scope_json TEXT NOT NULL,FOREIGN KEY(owner_kind,owner_id) REFERENCES store_external_partitions(owner_kind,owner_id))`
  },
  {
    sql: `CREATE TABLE store_external_jobs(id TEXT PRIMARY KEY,source_id TEXT NOT NULL REFERENCES store_external_lineages(id),owner_kind TEXT NOT NULL,owner_id TEXT NOT NULL,idempotency_key TEXT NOT NULL,input_digest TEXT NOT NULL,definition_json TEXT NOT NULL,state_json TEXT NOT NULL,generation INTEGER NOT NULL,status TEXT NOT NULL,lease_until BIGINT,attempt_id TEXT,revoked_at TEXT,UNIQUE(owner_kind,owner_id,idempotency_key))`
  },
  {
    sql: `CREATE TABLE store_external_files(job_id TEXT NOT NULL REFERENCES store_external_jobs(id),path TEXT NOT NULL,digest TEXT NOT NULL,size_bytes BIGINT NOT NULL,upload_key TEXT NOT NULL,PRIMARY KEY(job_id,path))`
  },
  { sql: `CREATE INDEX store_external_files_digest ON store_external_files(digest)` },
  {
    sql: `CREATE TABLE store_external_uploads(id TEXT PRIMARY KEY,job_id TEXT NOT NULL,path TEXT NOT NULL,digest TEXT NOT NULL,definition_json TEXT NOT NULL,FOREIGN KEY(job_id,path) REFERENCES store_external_files(job_id,path))`
  },
  {
    sql: `CREATE TABLE store_external_artifacts(job_id TEXT NOT NULL,path TEXT NOT NULL,artifact_id TEXT NOT NULL,upload_id TEXT NOT NULL UNIQUE REFERENCES store_external_uploads(id),PRIMARY KEY(job_id,path),FOREIGN KEY(job_id,path) REFERENCES store_external_files(job_id,path))`
  },
  {
    sql: `CREATE TABLE store_external_attempts(id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES store_external_jobs(id),generation INTEGER NOT NULL,definition_json TEXT NOT NULL,UNIQUE(job_id,generation))`
  },
  {
    sql: `CREATE TABLE store_external_scan_receipts(attempt_id TEXT PRIMARY KEY REFERENCES store_external_attempts(id),job_id TEXT NOT NULL REFERENCES store_external_jobs(id),receipt_json TEXT NOT NULL)`
  },
  {
    sql: `CREATE TABLE store_external_authorizations(id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES store_external_jobs(id),proof_json TEXT NOT NULL)`
  },
  { sql: `CREATE INDEX store_external_jobs_work ON store_external_jobs(status,lease_until)` },
  ...[
    'partitions',
    'lineages',
    'files',
    'uploads',
    'artifacts',
    'attempts',
    'scan_receipts',
    'authorizations'
  ].flatMap((table) => [
    {
      sql: `CREATE TRIGGER store_external_${table}_immutable_update BEFORE UPDATE ON store_external_${table} BEGIN SELECT RAISE(ABORT,'app_store_source_immutable'); END`
    },
    {
      sql: `CREATE TRIGGER store_external_${table}_immutable_delete BEFORE DELETE ON store_external_${table} BEGIN SELECT RAISE(ABORT,'app_store_source_immutable'); END`
    }
  ]),
  {
    sql: `CREATE TRIGGER store_external_job_definition_immutable BEFORE UPDATE OF id,source_id,owner_kind,owner_id,idempotency_key,input_digest,definition_json ON store_external_jobs BEGIN SELECT RAISE(ABORT,'app_store_source_immutable'); END`
  },
  {
    sql: `CREATE TRIGGER store_external_job_immutable_delete BEFORE DELETE ON store_external_jobs BEGIN SELECT RAISE(ABORT,'app_store_source_immutable'); END`
  }
];
