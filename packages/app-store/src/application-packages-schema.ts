import type { SqliteStatement } from '@keeco/storage';

export const applicationPackagesTables = [
  `CREATE TABLE application_package_owners (
    owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, partition_id TEXT NOT NULL UNIQUE,
    PRIMARY KEY(owner_kind,owner_id), UNIQUE(owner_kind,owner_id,partition_id)
  )`,
  `CREATE TABLE application_packages (
    id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
    package_digest TEXT NOT NULL, partition_id TEXT NOT NULL,
    generation_id TEXT NOT NULL, cipher_digest TEXT, cipher_size INTEGER,
    artifact_id TEXT, created_at TEXT NOT NULL,
    UNIQUE(owner_kind,owner_id,package_digest),
    FOREIGN KEY(owner_kind,owner_id,partition_id)
      REFERENCES application_package_owners(owner_kind,owner_id,partition_id),
    CHECK((cipher_digest IS NULL AND cipher_size IS NULL) OR
      (cipher_digest IS NOT NULL AND cipher_size>0)),
    CHECK(artifact_id IS NULL OR cipher_digest IS NOT NULL)
  )`
];
export const applicationPackagesSqliteSchema: SqliteStatement[] = [
  ...applicationPackagesTables.map((sql) => ({ sql })),
  {
    sql: `CREATE TRIGGER application_package_identity_immutable
      BEFORE UPDATE OF id,owner_kind,owner_id,package_digest,partition_id,created_at ON application_packages
      BEGIN SELECT RAISE(ABORT,'app_package_identity_immutable'); END`
  },
  {
    sql: `CREATE TRIGGER application_package_ready_immutable
      BEFORE UPDATE ON application_packages WHEN OLD.artifact_id IS NOT NULL
      BEGIN SELECT RAISE(ABORT,'app_package_ready_immutable'); END`
  }
];
