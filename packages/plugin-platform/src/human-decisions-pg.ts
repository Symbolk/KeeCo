import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool, PoolClient } from 'pg';
import type { RunStore, SqliteStoreDatabase } from '@keeco/agent-runtime';
import type { SqliteDriverResult } from '@keeco/storage';
import { HumanDecisions } from './human-decisions-sqlite.js';

/** Storage adapter for the shared inbox, not another decision engine.
 * The inbox's parameterized statements use positional `?` binds. Its tables
 * are created by migration 0284; timestamps remain canonical ISO text on both hosts.
 */
export class PgHumanDecisions extends HumanDecisions {
  constructor(
    pool: Pool,
    runs: Pick<RunStore, 'getRun' | 'revalidateSessionRun'>,
    now?: () => Date
  ) {
    const context = new AsyncLocalStorage<PoolClient>();
    const transaction = async <T>(work: (client: PoolClient) => Promise<T>): Promise<T> => {
      const current = context.getStore();
      if (current) return work(current);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await context.run(client, () => work(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    };
    const database: SqliteStoreDatabase = {
      async query(sql, params = []) {
        let position = 0;
        const result = await (context.getStore() ?? pool).query(
          sql.replace(/\?/g, () => `$${++position}`),
          [...params]
        );
        return { rows: result.rows, changes: result.rowCount ?? 0 };
      },
      async transaction(statements) {
        return transaction(async () => {
          const results: SqliteDriverResult[] = [];
          for (const statement of statements) {
            const result = await database.query(statement.sql, statement.params);
            if (statement.expectRows !== undefined && result.changes !== statement.expectRows)
              throw new Error('decision_revision_conflict');
            results.push(result);
          }
          return results;
        });
      },
      coordinate(key, work) {
        return transaction(async (client) => {
          if (key.startsWith('agent-run:')) {
            // Serialize with run mutation/stop/input admission in the existing PG ledger.
            await client.query('SELECT id FROM agent_runs WHERE id=$1 FOR UPDATE', [
              key.slice('agent-run:'.length)
            ]);
          } else {
            await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
          }
          return work();
        });
      }
    };
    super(database, runs, now, 'account');
  }

  override async initialize(): Promise<void> {
    // PG schema lifecycle belongs to migrations, never runtime DDL.
  }
}
