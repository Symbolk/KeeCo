import type { SqliteStatement } from '@keeco/storage';
export const appStoreAdmissionSchema: SqliteStatement[] = [
  {
    sql: `CREATE TABLE store_publication_admissions (
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL, version_id TEXT NOT NULL,
 head_revision INTEGER NOT NULL, decision_json TEXT NOT NULL,
 FOREIGN KEY(item_id,version_id) REFERENCES store_versions(item_id,id),
 UNIQUE(item_id,head_revision))`
  },
  {
    sql: `CREATE TRIGGER store_admission_immutable BEFORE UPDATE ON store_publication_admissions BEGIN SELECT RAISE(ABORT,'app_store_admission_immutable'); END`
  }
];
