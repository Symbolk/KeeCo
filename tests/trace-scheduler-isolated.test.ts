import { deferred } from './helpers/resource-deferred.js';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, InMemoryObjectStore } from '@keeco/storage';
import { archiveDueTraceTenants, archiveDueTraces, decodeTraceArchive } from '@keeco/traces';
import { newEntityId } from '@keeco/ids';

let pool: ReturnType<typeof createPool>,
  admin: ReturnType<typeof createPool>,
  other: ReturnType<typeof createPool>,
  schema: string;
beforeAll(async () => {
  const config = await loadConfig(resolve('.local/test-database.yaml'));
  if (!config.database) throw new Error('Dedicated test database required');
  schema = 'trace_resource_' + newEntityId().replaceAll('-', '');
  admin = createPool({ ...config.database, maxConnections: 1 }, () => {});
  await admin.query(`CREATE SCHEMA "${schema}"`);
  pool = createPool({ ...config.database, schema, maxConnections: 1 }, () => {});
  other = createPool({ ...config.database, schema, maxConnections: 1 }, () => {});
  await pool.query(await readFile(resolve('migrations/0056_request_traces.sql'), 'utf8'));
});
afterAll(async () => {
  await pool?.end();
  await other?.end();
  if (admin) {
    try {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await admin.end();
    }
  }
});
const insert = async (tenantId: string) => {
  const id = newEntityId();
  await pool.query(
    `INSERT INTO request_traces(request_id,tenant_id,user_id,status,total_tokens,completed_at)
    VALUES($1,$2,$3,'succeeded',10,now()-interval '30 days')`,
    [id, tenantId, newEntityId()]
  );
  return id;
};
it('scheduled entry applies all due tenants, with pool size one and readable cold copies', async () => {
  const store = new InMemoryObjectStore();
  const tenants = [newEntityId(), newEntityId()];
  for (const tenant of tenants) await insert(tenant);
  const reports: unknown[] = [],
    errors: unknown[] = [];
  await archiveDueTraceTenants(
    { pool, store, hotRetentionDays: 7 },
    (r) => reports.push(r),
    (e) => errors.push(e)
  );
  expect(errors).toEqual([]);
  expect(reports).toHaveLength(2);
  const ledger = await pool.query('SELECT * FROM trace_archive_ledger WHERE tenant_id=ANY($1)', [
    tenants
  ]);
  expect(ledger.rows).toHaveLength(2);
  for (const row of ledger.rows) {
    const bytes = await store.get(row.archive_key);
    expect(decodeTraceArchive<{ request_id: string }>(bytes!).request_id).toBe(row.request_id);
  }
  expect(
    (await pool.query('SELECT * FROM request_traces WHERE tenant_id=ANY($1)', [tenants])).rows
  ).toEqual([]);
});
it('coordinates automatic/manual workers and never deletes a row changed during object upload', async () => {
  const tenantId = newEntityId(),
    id = await insert(tenantId),
    store = new InMemoryObjectStore();
  const original = store.put.bind(store),
    entered = deferred<void>(),
    finish = deferred<void>();
  store.put = async (...args) => {
    entered.resolve();
    await finish.promise;
    return original(...args);
  };
  const first = archiveDueTraces({ pool, store, tenantId, hotRetentionDays: 7 }, { apply: true });
  await entered.promise;
  expect(
    (await archiveDueTraces({ pool: other, store, tenantId, hotRetentionDays: 7 }, { apply: true }))
      .uploaded
  ).toBe(0);
  await other.query('UPDATE request_traces SET total_tokens=20 WHERE request_id=$1', [id]);
  finish.resolve();
  expect((await first).deleted).toBe(0);
  store.put = original;
  expect(
    (await archiveDueTraces({ pool, store, tenantId, hotRetentionDays: 7 }, { apply: true }))
      .deleted
  ).toBe(1);
  expect(
    (await pool.query('SELECT total_tokens FROM trace_archive_ledger WHERE request_id=$1', [id]))
      .rows[0]?.total_tokens
  ).toBe(20);
});
