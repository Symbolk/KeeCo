import type { SqliteDatabase } from '@keeco/storage';
import { ExternalPublicationStore } from './external-publication-store.js';
import { externalPublicationSchema } from './external-publication-schema.js';
import { writeAppStoreSqliteStatements } from './sqlite-statements.js';

export class SqliteExternalPublicationStore extends ExternalPublicationStore {
  static async open(db: SqliteDatabase): Promise<SqliteExternalPublicationStore> {
    await db.migrate('app-store-external-publication', 1, externalPublicationSchema);
    return new SqliteExternalPublicationStore({
      query: async (sql, params) => (await db.query(sql, params)).rows,
      write: (statements) => writeAppStoreSqliteStatements(db, statements),
      coordinate: (key, work) => db.coordinate(key, work),
      guard: (id, generation, attemptId, now, work) =>
        db.withCommitGuard(
          [
            {
              sql: "SELECT id FROM store_external_jobs WHERE id=? AND generation=? AND (attempt_id=? OR (attempt_id IS NULL AND ? IS NULL)) AND lease_until>MAX(?,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)) AND revoked_at IS NULL AND status IN ('awaiting-upload','scanning','publishing')",
              params: [id, generation, attemptId, attemptId, now],
              expectRows: 1
            }
          ],
          work
        )
    });
  }
}
