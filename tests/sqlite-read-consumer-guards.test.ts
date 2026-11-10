import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SqliteDatabase, type SqliteStatement } from '@keeco/storage';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-read-guards-'));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  await db.query('CREATE TABLE permission (allowed INTEGER, bytes BLOB)');
  await db.query('INSERT INTO permission VALUES(1,?)', [new Uint8Array([7])]);
  const guard: SqliteStatement = {
    sql: 'SELECT 1 FROM permission WHERE allowed=?',
    params: [1],
    expectRows: 1
  };
  return {
    db,
    guard,
    cleanup: async () => {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  };
}

it('retains successful original predicates through a read consumer but leaves default scope unchanged', async () => {
  const f = await fixture();
  try {
    await f.db.withCommitGuard([f.guard], () => f.db.query('SELECT 1'));
    await f.db.query('UPDATE permission SET allowed=0');
    await f.db.query('SELECT 1');
    await f.db.query('UPDATE permission SET allowed=1');
    await expect(
      f.db.withReadConsumerGuard(async () => {
        await f.db.withCommitGuard([f.guard], () => f.db.query('SELECT 1'));
        await f.db.query('UPDATE permission SET allowed=0');
      })
    ).rejects.toThrow('sqlite_compare_and_swap_failed');
    await f.db.query('SELECT 1');
  } finally {
    await f.cleanup();
  }
});

it('snapshots original predicate parameters including bytes and exactly deduplicates nested repetitions', async () => {
  const f = await fixture();
  try {
    await f.db.withReadConsumerGuard(async () => {
      const bytes = new Uint8Array([7]);
      const guard: SqliteStatement = {
        sql: 'SELECT 1 FROM permission WHERE bytes=?',
        params: [bytes],
        expectRows: 1
      };
      await f.db.withCommitGuard([guard], () => f.db.query('SELECT 1'));
      bytes[0] = 9;
      guard.sql = 'SELECT 1 WHERE 0';
      await f.db.withReadConsumerGuard(async () => {
        for (let i = 0; i < 1001; i++) await f.db.withCommitGuard([f.guard], async () => undefined);
      });
    });
    await expect(
      f.db.withReadConsumerGuard(async () => {
        for (let i = 0; i < 1001; i++)
          await f.db.withCommitGuard(
            [{ sql: `SELECT ${i}`, expectRows: 1 }],
            async () => undefined
          );
      })
    ).rejects.toThrow('sqlite_request_limit');
  } finally {
    await f.cleanup();
  }
});

it('cannot turn a failed original authority into a successful read by catching its error', async () => {
  const f = await fixture();
  try {
    await f.db.query('UPDATE permission SET allowed=0');
    await expect(
      f.db.withReadConsumerGuard(async () => {
        try {
          await f.db.withCommitGuard([f.guard], () => f.db.query('SELECT 1'));
        } catch {
          /* caller recovery cannot grant */
        }
      })
    ).rejects.toThrow('sqlite_compare_and_swap_failed');
    await f.db.query('SELECT 1');
    const controller = new AbortController();
    await expect(
      f.db.withReadConsumerGuard(async () => {
        controller.abort(new Error('cancelled'));
        controller.signal.throwIfAborted();
      })
    ).rejects.toThrow('cancelled');
    await f.db.withReadConsumerGuard(async () => undefined);
  } finally {
    await f.cleanup();
  }
});

it('closes retained scope before detached work and keeps concurrent requests independent', async () => {
  const f = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let child!: Promise<void>;
  try {
    await f.db.withReadConsumerGuard(async () => {
      await f.db.withCommitGuard([f.guard], async () => {
        child = (async () => {
          await gate;
          await f.db.query('SELECT 1');
          await expect(
            f.db.withCommitGuard([{ sql: 'SELECT 1 WHERE 0', expectRows: 1 }], () =>
              f.db.query('SELECT 1')
            )
          ).rejects.toThrow();
        })();
      });
    });
    await f.db.query('UPDATE permission SET allowed=0');
    await f.db.withReadConsumerGuard(async () => {
      release();
      await child;
    });
    await Promise.all([
      expect(
        f.db.withReadConsumerGuard(() =>
          f.db.withCommitGuard([f.guard], () => f.db.query('SELECT 1'))
        )
      ).rejects.toThrow(),
      f.db.withReadConsumerGuard(() => f.db.query('SELECT 1'))
    ]);
  } finally {
    release();
    await f.cleanup();
  }
});

it('preserves commit and lifecycle checks in explicit query-only mode and resumes writes after it ends', async () => {
  const f = await fixture();
  try {
    await f.db.query('PRAGMA query_only=ON');
    const guard = { ...f.guard, beforeCommit: true as const };
    const controller = new AbortController();
    const lifetime = {
      get active() {
        return !controller.signal.aborted;
      },
      onDispose(callback: () => void) {
        controller.signal.addEventListener('abort', callback);
        return () => controller.signal.removeEventListener('abort', callback);
      }
    };
    expect(
      await f.db.withLifecycleCommitGuard(lifetime, () =>
        f.db.withReadConsumerGuard(() =>
          f.db.withCommitGuard([guard], () => f.db.query('SELECT allowed FROM permission'))
        )
      )
    ).toMatchObject({ rows: [{ allowed: 1 }] });
    await expect(
      f.db.withCommitGuard([guard], () => f.db.query('UPDATE permission SET allowed=0'))
    ).rejects.toThrow('readonly');
    await expect(
      f.db.transaction([
        { sql: 'SELECT allowed FROM permission' },
        { sql: 'SELECT 1 WHERE 0', expectRows: 1 }
      ])
    ).rejects.toMatchObject({ code: 'sqlite_compare_and_swap_failed' });
    await expect(
      f.db.withLifecycleCommitGuard(lifetime, async () => {
        await f.db.withCommitGuard([guard], () => f.db.query('SELECT 1'));
        controller.abort();
      })
    ).rejects.toMatchObject({ code: 'sqlite_lifecycle_revoked' });
    expect((await f.db.query('SELECT allowed FROM permission')).rows).toEqual([{ allowed: 1 }]);
    await f.db.query('PRAGMA query_only=OFF');
    await f.db.withCommitGuard([guard], () =>
      f.db.query('UPDATE permission SET bytes=?', [new Uint8Array([9])])
    );
    expect((await f.db.query('SELECT bytes FROM permission')).rows[0]?.bytes).toEqual(
      new Uint8Array([9])
    );
  } finally {
    await f.db.query('PRAGMA query_only=OFF');
    await f.cleanup();
  }
});

it('rolls back a derived write if read authorization is withdrawn between observation and publication', async () => {
  const f = await fixture();
  try {
    await f.db.query('CREATE TABLE notices (label TEXT)');
    const read = () => f.db.withCommitGuard([f.guard], async () => 'calendar conflict');
    let observed!: () => void;
    let resume!: () => void;
    const ready = new Promise<void>((resolve) => {
      observed = resolve;
    });
    const release = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const work = f.db.consumeGuardedReads(read, async (label) => {
      observed();
      await release;
      await f.db.query('INSERT INTO notices VALUES (?)', [label]);
    });
    await ready;
    await f.db.query('UPDATE permission SET allowed=0');
    resume();
    await expect(work).rejects.toThrow();
    expect((await f.db.query('SELECT * FROM notices')).rows).toHaveLength(0);
  } finally {
    await f.cleanup();
  }
});
