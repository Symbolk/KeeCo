import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { it, expect } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  MemoryBudgetReservations,
  SqliteBudgetReservations,
  PgBudgetReservations,
  type BudgetReservationStore
} from '@keeco/quota';
import { SqliteDatabase, createPool, migrate } from '@keeco/storage';
import { loadConfig } from '@keeco/config';
import { dropTestSchema } from './helpers/bounded-test-database.js';

async function verify(store: BudgetReservationStore) {
  const tenantId = newEntityId(),
    bucket = `goal:${newEntityId()}:tokens`;
  const request = { tenantId, bucket, amount: 60, limit: 1000, windowMs: null };
  expect(await store.usage!(tenantId, bucket)).toEqual({ charged: 0, reserved: 0 });
  const first = newEntityId();
  await store.reserve({ ...request, id: first });
  await store.settle(first, 40);
  const unknown = newEntityId();
  await store.reserve({ ...request, id: unknown });
  await store.settle(unknown, null);
  await store.reserve({ ...request, id: newEntityId(), tenantId: newEntityId() });
  await store.reserve({ ...request, id: newEntityId(), bucket: 'other' });
  expect(await store.usage!(tenantId, bucket)).toEqual({ charged: 40, reserved: 60 });
  // A read cannot release the unknown hold or spend remaining capacity.
  expect(await store.usage!(tenantId, bucket)).toEqual({ charged: 40, reserved: 60 });
  await store.settle(unknown, 0);
  expect(await store.usage!(tenantId, bucket)).toEqual({ charged: 40, reserved: 0 });
  return { tenantId, bucket };
}
it('reads separate charges and unresolved holds from memory with tenant and bucket isolation', async () => {
  await verify(new MemoryBudgetReservations());
});
it('excludes expired settled windows but retains old unknown holds and lifetime charges', async () => {
  let now = 0;
  const store = new MemoryBudgetReservations(() => now);
  const input = { tenantId: newEntityId(), bucket: 'timed', amount: 10, limit: 100, windowMs: 1 };
  const settled = newEntityId();
  await store.reserve({ ...input, id: settled });
  await store.settle(settled, 5);
  await store.reserve({ ...input, id: newEntityId() });
  now = 1_000_000;
  expect(await store.usage(input.tenantId, input.bucket)).toEqual({ charged: 0, reserved: 10 });
});
it('preserves the SQLite usage snapshot after closing and reopening its real database', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-budget-view-'));
  const path = join(root, 'isolated.sqlite');
  let db = await SqliteDatabase.open(path);
  try {
    let store = new SqliteBudgetReservations(db);
    await store.initialize();
    const key = await verify(store);
    await db.close();
    db = await SqliteDatabase.open(path);
    store = new SqliteBudgetReservations(db);
    await store.initialize();
    expect(await store.usage(key.tenantId, key.bucket)).toEqual({ charged: 40, reserved: 0 });
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
it.skipIf(!existsSync('.local/test-database.yaml'))(
  'reads the PostgreSQL ledger in an isolated schema',
  async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw Error('Missing isolated database');
    const schema = `goal_usage_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...config.database, schema }, () => {});
    try {
      await migrate(pool, resolve('migrations'), schema);
      await verify(new PgBudgetReservations(pool));
    } finally {
      try {
        await dropTestSchema(pool, schema);
      } finally {
        await pool.end();
      }
    }
  }
);
