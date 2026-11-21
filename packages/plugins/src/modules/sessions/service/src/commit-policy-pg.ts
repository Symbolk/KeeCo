import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool, PoolClient } from 'pg';

type Check = (client: PoolClient) => Promise<void>;
const checks = new AsyncLocalStorage<readonly { pool: Pool; check: Check }[]>();

/** A request can span several original Session transactions. Enlist its
 * authorization on each committing client without reserving a second connection. */
export function withSessionCommitPolicy<T>(pool: Pool, check: Check, work: () => Promise<T>) {
  return checks.run([...(checks.getStore() ?? []), { pool, check }], work);
}

export async function checkSessionCommitPolicy(pool: Pool, client: PoolClient) {
  for (const entry of checks.getStore() ?? []) {
    if (entry.pool === pool) await entry.check(client);
  }
}

export async function commitSessionTransaction(pool: Pool, client: PoolClient) {
  await checkSessionCommitPolicy(pool, client);
  await client.query('COMMIT');
}
