import type { Pool } from 'pg';
import { pgCoordinatedTransaction, pgExecutor, pgTransaction } from '@keeco/storage';
import {
  ApplicationError,
  StoredAppCatalog,
  type ApplicationDatabase
} from './application-catalog.js';

function parameters(sql: string) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

export function pgApplicationDatabase(pool: Pool): ApplicationDatabase {
  return {
    read: async (sql, values) => (await pgExecutor(pool).query(parameters(sql), values)).rows,
    coordinate: (work) => pgCoordinatedTransaction(pool, 'application-catalog', work),
    withCommitGuard: (guards, work) =>
      pgTransaction(pool, async (client) => {
        const check = async () => {
          for (const guard of guards) {
            const result = await client.query(
              parameters(
                guard.sql.replaceAll(
                  '__APP_NOW_MS__',
                  '(EXTRACT(EPOCH FROM clock_timestamp())*1000)::bigint'
                ) + ' FOR SHARE'
              ),
              guard.params
            );
            if (guard.expectRows !== undefined && result.rowCount !== guard.expectRows)
              throw new ApplicationError('app_conflict');
          }
        };
        await check();
        const result = await work();
        await check();
        return result;
      }),
    async write(statements) {
      await pgTransaction(pool, async (client) => {
        for (const statement of statements) {
          const result = await client.query(parameters(statement.sql), statement.params);
          if (statement.expectRows !== undefined && result.rowCount !== statement.expectRows)
            throw new ApplicationError('app_conflict');
        }
      });
    }
  };
}
export class PgAppCatalog extends StoredAppCatalog {
  constructor(pool: Pool) {
    super(pgApplicationDatabase(pool));
  }
}
