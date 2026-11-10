import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { acquireProjectWorkspaceLock } from '../packages/execution-plane/src/project-workspace-lock.js';
import { boundedTestDatabase } from './helpers/bounded-test-database.js';

const pgTest = existsSync('.local/test-database.yaml') ? it : it.skip;
pgTest(
  'waiting workspaces leave connections available for file writes and nested credential owner checks',
  async () => {
    const base = await loadConfig('.local/test-database.yaml');
    if (!base.database) throw Error('Dedicated test database required');
    const schema = `workspace_lock_${randomBytes(8).toString('hex')}`;
    const pool = createPool(
      { ...boundedTestDatabase(base.database, schema), maxConnections: 3 },
      () => {}
    );
    const external = createPool(
      { ...boundedTestDatabase(base.database, schema), maxConnections: 1 },
      () => {}
    );
    const key = `${schema}:project`;
    const controller = new AbortController();
    let held: Awaited<ReturnType<typeof acquireProjectWorkspaceLock>> = null;
    let waiting:
      | Promise<PromiseSettledResult<Awaited<ReturnType<typeof acquireProjectWorkspaceLock>>>[]>
      | undefined;
    try {
      await pool.query(`CREATE SCHEMA "${schema}"`);
      held = await acquireProjectWorkspaceLock(pool, key);
      waiting = Promise.allSettled(
        Array.from({ length: 8 }, (_, index) =>
          acquireProjectWorkspaceLock(pool, index % 2 ? key : `${schema}:other`, {
            signal: controller.signal,
            pollMs: 5
          })
        )
      );
      // The two remaining clients must be simultaneously obtainable while eight
      // callers wait. Holding clients in the advisory-lock retry loop deadlocks here.
      const credential = await pool.connect();
      try {
        const owner = await pool.connect();
        try {
          expect((await owner.query('SELECT 1 AS ready')).rows[0].ready).toBe(1);
        } finally {
          owner.release();
        }
      } finally {
        credential.release();
      }
      controller.abort();
      expect((await waiting).every((result) => result.status === 'rejected')).toBe(true);
      await held!.release();
      held = null;
      const again = await acquireProjectWorkspaceLock(pool, key, { wait: false });
      expect(again).not.toBeNull();
      await again!.release();

      // A lock held by another API/worker process must also return its waiting
      // connection to the pool between probes.
      await external.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [key]);
      expect(await acquireProjectWorkspaceLock(pool, key, { wait: false })).toBeNull();
      expect(pool.idleCount).toBe(pool.totalCount);
      await expect(
        acquireProjectWorkspaceLock(pool, key, { timeoutMs: 15, pollMs: 5 })
      ).rejects.toThrow('已有命令');
      expect(pool.idleCount).toBe(pool.totalCount);
      const cancelled = new AbortController();
      const aborted = acquireProjectWorkspaceLock(pool, key, {
        signal: cancelled.signal,
        pollMs: 5
      });
      const rejected = expect(aborted).rejects.toThrow();
      await expect.poll(() => pool.idleCount === pool.totalCount).toBe(true);
      cancelled.abort();
      await rejected;
      await external.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [key]);
      const afterRemote = await acquireProjectWorkspaceLock(pool, key, { wait: false });
      expect(afterRemote).not.toBeNull();
      await afterRemote!.release();
      await afterRemote!.release();
      expect(pool.idleCount).toBe(pool.totalCount);
    } finally {
      controller.abort();
      await waiting;
      await held?.release();
      try {
        await external.end();
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}"`);
      } finally {
        await pool.end();
      }
    }
  },
  30000
);

it('destroys a session when unlocking fails and releases the workspace allocation', async () => {
  const release = vi.fn();
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [{ locked: true }] })
    .mockRejectedValueOnce(Error('socket closed'));
  const pool = {
    options: { max: 3 },
    connect: vi.fn().mockResolvedValue({ query, release })
  } as unknown as Pool;
  const lock = await acquireProjectWorkspaceLock(pool, 'project');
  await expect(lock!.release()).rejects.toThrow('socket closed');
  expect(release).toHaveBeenCalledWith(true);
  query.mockResolvedValue({ rows: [{ locked: true }] });
  const next = await acquireProjectWorkspaceLock(pool, 'project', { wait: false });
  expect(next).not.toBeNull();
  await next!.release();
});

it('returns an ambiguous acquisition failure to a destroyed session instead of reusing it', async () => {
  const release = vi.fn();
  const query = vi
    .fn()
    .mockRejectedValueOnce(Error('response lost'))
    .mockResolvedValue({ rows: [{ locked: true }] });
  const pool = {
    options: { max: 3 },
    connect: vi.fn().mockResolvedValue({ query, release })
  } as unknown as Pool;
  await expect(acquireProjectWorkspaceLock(pool, 'project')).rejects.toThrow('response lost');
  expect(release).toHaveBeenCalledWith(true);
  const next = await acquireProjectWorkspaceLock(pool, 'project', { wait: false });
  expect(next).not.toBeNull();
  await next!.release();
});

it('rejects an undersized pool without starting a workspace that cannot synchronize', async () => {
  const connect = vi.fn();
  const pool = { options: { max: 2 }, connect } as unknown as Pool;
  await expect(acquireProjectWorkspaceLock(pool, 'project')).rejects.toThrow('项目执行资源不足');
  expect(connect).not.toHaveBeenCalled();
});
