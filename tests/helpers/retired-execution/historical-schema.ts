import { resolve } from 'node:path';
import { createPool, migrate } from '@keeco/storage';

/** Historical readers join retired resource rows to current Session and Run authorities.
 * Both schemas belong exclusively to this fixture. Current tables resolve first. */
export async function withRetiredTables(
  database: Parameters<typeof createPool>[0],
  executionScope?: string
) {
  const historical = database.schema + '_history';
  const legacy = createPool({ ...database, schema: historical }, () => {});
  try {
    await migrate(legacy, resolve('migrations'), historical, { throughVersion: '0202' });
    const reader = createPool(
      { ...database, schema: database.schema + ',' + historical },
      () => {},
      executionScope
    );
    return {
      reader,
      legacy,
      async close() {
        await reader.end();
        try {
          await legacy.query(`DROP SCHEMA IF EXISTS "${historical}" CASCADE`);
        } finally {
          await legacy.end();
        }
      }
    };
  } catch (error) {
    try {
      await legacy.query(`DROP SCHEMA IF EXISTS "${historical}" CASCADE`);
    } finally {
      await legacy.end();
    }
    throw error;
  }
}
