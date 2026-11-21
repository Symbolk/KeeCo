import type { Pool } from 'pg';
import { pgCoordinatedTransaction, pgExecutor } from '@keeco/storage';
import { ExternalPublicationStore } from './external-publication-store.js';
import { writeAppStoreStatements } from './pg-statements.js';
import { AppStoreError } from './catalog.js';
const sql = (value: string) => {
  let index = 0;
  return value.replaceAll('?', () => `$${++index}`);
};
export class PgExternalPublicationStore extends ExternalPublicationStore {
  constructor(pool: Pool) {
    super({
      query: async (statement, params) =>
        (await pgExecutor(pool).query(sql(statement), params)).rows,
      write: (statements) =>
        writeAppStoreStatements(
          pool,
          statements.map((s) => ({ ...s, sql: sql(s.sql) }))
        ),
      coordinate: (key, work) => pgCoordinatedTransaction(pool, key, work),
      guard: (id, generation, attemptId, now, work) =>
        pgCoordinatedTransaction(pool, `external-job:${id}`, async () => {
          const result = await pgExecutor(pool).query(
            "SELECT id FROM plugin_resource_external_jobs WHERE id=$1 AND generation=$2 AND attempt_id IS NOT DISTINCT FROM $3::text AND lease_until>GREATEST($4,EXTRACT(EPOCH FROM clock_timestamp())*1000) AND revoked_at IS NULL AND status IN ('awaiting-upload','scanning','publishing') FOR UPDATE",
            [id, generation, attemptId, now]
          );
          if (!result.rowCount) throw new AppStoreError('app_store_operation_stale');
          return work();
        })
    });
  }
}
