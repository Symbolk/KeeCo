import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool, PoolClient } from 'pg';

const contexts = new AsyncLocalStorage<
  ReadonlyMap<Pool, { client: PoolClient; active: boolean; failed: boolean; failure?: unknown }>
>();

/** Domain owners sharing one pool join the same transaction during atomic authority activation. */
export function pgExecutor(pool: Pool): Pool | PoolClient {
  const context = contexts.getStore()?.get(pool);
  if (context && !context.active) throw new Error('pg_transaction_closed');
  return context?.client ?? pool;
}

export async function pgTransaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const inherited = contexts.getStore();
  const existing = inherited?.get(pool);
  if (existing) {
    if (!existing.active) throw new Error('pg_transaction_closed');
    try {
      return await work(existing.client);
    } catch (error) {
      existing.failed = true;
      existing.failure = error;
      throw error;
    }
  }
  const client = await pool.connect();
  const context: { client: PoolClient; active: boolean; failed: boolean; failure?: unknown } = {
    client,
    active: true,
    failed: false
  };
  try {
    await client.query('BEGIN');
    const result = await contexts.run(new Map([...(inherited ?? []), [pool, context]]), () =>
      work(client)
    );
    if (context.failed) throw context.failure;
    context.active = false;
    await client.query('COMMIT');
    return result;
  } catch (error) {
    context.active = false;
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    context.active = false;
    client.release();
  }
}

// Only the resource named by the active dispatch may attest participation.
interface ResourceWriter {
  readonly runId: string;
  readonly callId: string;
  readonly attemptId: string;
  readonly writerFence: string;
}
const resourceCommits = new AsyncLocalStorage<{
  pool: Pool;
  capability: string;
  writer: ResourceWriter;
  joined: boolean;
}>();

export function pgResourceResult<T>(
  pool: Pool,
  capability: string,
  writer: ResourceWriter,
  work: () => Promise<T>
) {
  return pgTransaction(pool, () => {
    const commit = { pool, capability, writer, joined: false };
    return resourceCommits.run(commit, async () => {
      const result = await work();
      if (!commit.joined) throw new Error('resource_transaction_not_joined');
      return result;
    });
  });
}

/** Called inside pgResourceMutation after the locked dispatch row identifies an atomic write. */
export function requirePgResourceResult(): void {
  if (!resourceCommits.getStore()) throw new Error('resource_transaction_required');
}

export function pgResourceMutation<T>(
  pool: Pool,
  capability: string,
  writer: ResourceWriter | undefined,
  work: (client: PoolClient) => Promise<T>
) {
  const commit = resourceCommits.getStore();
  if (
    commit &&
    (commit.pool !== pool ||
      commit.capability !== capability ||
      commit.writer.runId !== writer?.runId ||
      commit.writer.callId !== writer.callId ||
      commit.writer.attemptId !== writer.attemptId ||
      commit.writer.writerFence !== writer.writerFence)
  )
    throw new Error('resource_transaction_mismatch');
  return pgTransaction(pool, async (client) => {
    const value = await work(client);
    if (commit) commit.joined = true;
    return value;
  });
}

const coordinated = new WeakMap<Pool, Map<string, Promise<unknown>>>();

/** Queue local contenders before borrowing a connection; database locks still
 * serialize different host processes. Waiting on the same advisory lock must
 * not consume the whole pool needed by the owner to finish its transaction. */
export function pgCoordinatedTransaction<T>(
  pool: Pool,
  key: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  if (contexts.getStore()?.get(pool)?.active)
    return pgTransaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [key]);
      return work(client);
    });
  let queue = coordinated.get(pool);
  if (!queue) coordinated.set(pool, (queue = new Map()));
  const previous = queue.get(key) ?? Promise.resolve();
  const current = previous
    .catch(() => undefined)
    .then(() =>
      pgTransaction(pool, async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [key]);
        return work(client);
      })
    );
  queue.set(key, current);
  void current
    .finally(() => {
      if (queue.get(key) === current) queue.delete(key);
    })
    .catch(() => undefined);
  return current;
}
