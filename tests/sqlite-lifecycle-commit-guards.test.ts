import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';

function lifecycle() {
  let active = true;
  const listeners = new Set<() => void>();
  return {
    get active() {
      return active;
    },
    listeners,
    onDispose(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      active = false;
      for (const listener of listeners) listener();
    }
  };
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-lifecycle-guard-'));
  const path = join(root, 'isolated.sqlite');
  let opened: SqliteDatabase | undefined, probe: DatabaseSync | undefined;
  try {
    opened = await SqliteDatabase.open(path);
    await opened.query('CREATE TABLE effects(value INTEGER)');
    probe = new DatabaseSync(path);
    probe.exec('PRAGMA busy_timeout=0');
  } catch (error) {
    probe?.close();
    try {
      await opened?.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
    throw error;
  }
  const db = opened,
    lockProbe = probe;
  return {
    db,
    async inTransaction() {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        try {
          lockProbe.exec('BEGIN IMMEDIATE');
          lockProbe.exec('ROLLBACK');
        } catch (error) {
          if (/locked|busy/.test(String(error))) return;
          throw error;
        }
        await setTimeout(1);
      }
      throw new Error('Worker transaction was not observed');
    },
    async close() {
      lockProbe.close();
      try {
        await db.close();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  };
}
// A real worker-side statement holds its write transaction long enough for the main
// thread to observe the lock and revoke the fence after the initial active check.
const slow =
  'WITH RECURSIVE n(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM n WHERE x<2000000) SELECT sum(x) AS total FROM n';
it('commits active work, preserves SQL predicates, nested scopes and ordinary calls', async () => {
  const f = await fixture(),
    outer = lifecycle(),
    inner = lifecycle();
  try {
    await f.db.withLifecycleCommitGuard(outer, async () => {
      await f.db.withLifecycleCommitGuard(inner, () => f.db.query('INSERT INTO effects VALUES(1)'));
      await f.db.query('INSERT INTO effects VALUES(2)');
      await expect(
        f.db.withCommitGuard([{ sql: 'SELECT 1 WHERE 0', expectRows: 1 }], () =>
          f.db.query('INSERT INTO effects VALUES(3)')
        )
      ).rejects.toThrow('sqlite_compare_and_swap_failed');
    });
    expect(outer.listeners.size).toBe(0);
    expect(inner.listeners.size).toBe(0);
    await f.db.query('INSERT INTO effects VALUES(4)');
    expect(
      (await f.db.query('SELECT value FROM effects ORDER BY value')).rows.map((row) => row.value)
    ).toEqual([1, 2, 4]);
    outer.dispose();
    await expect(
      f.db.withLifecycleCommitGuard(outer, () => f.db.query('INSERT INTO effects VALUES(5)'))
    ).rejects.toThrow('sqlite_lifecycle_revoked');
    expect(outer.listeners.size).toBe(0);
  } finally {
    await f.close();
  }
});
it('rolls back worker writes when disposal occurs during the real transaction', async () => {
  const f = await fixture(),
    life = lifecycle();
  try {
    const pending = f.db.withLifecycleCommitGuard(life, () =>
      f.db.transaction([{ sql: 'INSERT INTO effects VALUES(1)' }, { sql: slow }])
    );
    const refused = expect(pending).rejects.toThrow('sqlite_lifecycle_revoked');
    await f.inTransaction();
    life.dispose();
    await refused;
    expect((await f.db.query('SELECT value FROM effects')).rows).toEqual([]);
  } finally {
    await f.close();
  }
});
it('refuses a revoked request already queued behind a worker transaction', async () => {
  const f = await fixture(),
    life = lifecycle();
  try {
    const blocking = f.db.transaction([{ sql: slow }]);
    await f.inTransaction();
    const pending = f.db.withLifecycleCommitGuard(life, () =>
      f.db.query('INSERT INTO effects VALUES(1)')
    );
    const refused = expect(pending).rejects.toThrow('sqlite_lifecycle_revoked');
    life.dispose();
    await blocking;
    await refused;
    expect((await f.db.query('SELECT value FROM effects')).rows).toEqual([]);
  } finally {
    await f.close();
  }
});
it('closes failed/nested intervals and never lets detached work inherit an unguarded write', async () => {
  const f = await fixture(),
    life = lifecycle(),
    inner = lifecycle();
  let release!: () => void, detached: Promise<unknown> | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await f.db.withLifecycleCommitGuard(life, async () => {
      await expect(
        f.db.withLifecycleCommitGuard(inner, async () => {
          detached = (async () => {
            await gate;
            return f.db.query('INSERT INTO effects VALUES(1)');
          })();
          throw new Error('operation failed');
        })
      ).rejects.toThrow('operation failed');
      expect(inner.listeners.size).toBe(0);
      const refused = expect(detached).rejects.toThrow('sqlite_lifecycle_revoked');
      release();
      await refused;
      await f.db.query('INSERT INTO effects VALUES(2)');
    });
    expect(life.listeners.size).toBe(0);
    expect((await f.db.query('SELECT value FROM effects')).rows.map((row) => row.value)).toEqual([
      2
    ]);
  } finally {
    release();
    await detached?.catch(() => {});
    await f.close();
  }
});

it('withholds a receipt after disposal without undoing an already committed transaction', async () => {
  const f = await fixture(),
    life = lifecycle();
  try {
    await expect(
      f.db.withLifecycleCommitGuard(life, async () => {
        await f.db.query('INSERT INTO effects VALUES(1)');
        life.dispose();
        return 'receipt';
      })
    ).rejects.toThrow('sqlite_lifecycle_revoked');
    expect((await f.db.query('SELECT value FROM effects')).rows.map((row) => row.value)).toEqual([
      1
    ]);
    expect(life.listeners.size).toBe(0);
  } finally {
    await f.close();
  }
});
