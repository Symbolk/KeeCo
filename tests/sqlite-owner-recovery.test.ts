import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';

it('keeps CPU-heavy SQLite work off the event loop and rejects excess queued work', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-sqlite-queue-'));
  const db = await SqliteDatabase.open(join(directory, 'authority.db'));
  try {
    let finished = false;
    const busy = db
      .query(
        'WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<3000000) SELECT sum(x) FROM n'
      )
      .finally(() => {
        finished = true;
      });
    const queued = Array.from({ length: 128 }, () => db.query('SELECT 1'));
    const settled = Promise.allSettled(queued);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(finished).toBe(false);
    await busy;
    expect(
      (await settled).filter(
        (item) => item.status === 'rejected' && String(item.reason).includes('sqlite_queue_full')
      )
    ).toHaveLength(1);
    expect((await db.query('SELECT 2 AS alive')).rows[0]?.alive).toBe(2);
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('recovers the OS owner lock and committed WAL after abrupt process death', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-sqlite-crash-'));
  const filename = join(directory, 'authority.db');
  let child: ChildProcess | undefined, db: SqliteDatabase | undefined;
  try {
    child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import {SqliteDatabase} from '@keeco/storage';
      const db=await SqliteDatabase.open(process.env.RESOURCE_TEST_DB);
      await db.query('CREATE TABLE facts (value TEXT PRIMARY KEY)');
      await db.query("INSERT INTO facts VALUES ('committed')");
      void db.transaction([{sql:"INSERT INTO facts VALUES ('uncommitted')"},{sql:'WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100000000) SELECT sum(x) FROM n'}]);
      process.send('transaction-started');
    `
      ],
      {
        cwd: process.cwd(),
        env: { ...process.env, RESOURCE_TEST_DB: filename },
        stdio: ['ignore', 'ignore', 'ignore', 'ipc']
      }
    );
    await Promise.race([
      once(child, 'message'),
      once(child, 'exit').then(() => {
        throw new Error('child exited before transaction');
      })
    ]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
    db = await SqliteDatabase.open(filename);
    expect((await db.query('SELECT value FROM facts')).rows).toEqual([{ value: 'committed' }]);
    expect((await db.query('PRAGMA integrity_check')).rows[0]?.integrity_check).toBe('ok');
  } finally {
    if (child?.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await db?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
