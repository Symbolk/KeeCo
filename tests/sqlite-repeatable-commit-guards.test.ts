import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { expect, it, vi } from 'vitest';
import { SqliteDatabase, type SqliteStatement } from '@keeco/storage';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-repeatable-guards-'));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  await db.query('CREATE TABLE policy (allowed INTEGER, bytes BLOB)');
  await db.query('INSERT INTO policy VALUES (1,?)', [new Uint8Array([7])]);
  const guard: SqliteStatement = {
    sql: 'SELECT 1 FROM policy WHERE allowed=?',
    params: [1],
    expectRows: 1,
    repeatableRead: true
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

it('collapses explicit identical predicates in one request and rechecks every later transaction', async () => {
  const f = await fixture();
  try {
    await f.db
      .withCommitGuard(
        Array.from({ length: 1001 }, () => ({ ...f.guard })),
        () => f.db.withCommitGuard([{ ...f.guard }], () => f.db.query('SELECT 42 AS answer'))
      )
      .then((result) => expect(result.rows).toEqual([{ answer: 42 }]));
    await f.db.query('UPDATE policy SET allowed=0');
    await expect(
      f.db.withCommitGuard([f.guard, { ...f.guard }], () => f.db.query('SELECT 1'))
    ).rejects.toThrow('sqlite_compare_and_swap_failed');
  } finally {
    await f.cleanup();
  }
});

it('keeps differing SQL, typed parameters, bytes and expected counts separate', async () => {
  const f = await fixture();
  try {
    for (const other of [
      { ...f.guard, params: [0] },
      { ...f.guard, expectRows: 0 },
      { ...f.guard, sql: 'SELECT 1 FROM policy WHERE allowed=? AND 0' }
    ])
      await expect(
        f.db.withCommitGuard([f.guard, other], () => f.db.query('SELECT 1'))
      ).rejects.toThrow('sqlite_compare_and_swap_failed');
    const bytes: SqliteStatement = {
      ...f.guard,
      sql: 'SELECT 1 FROM policy WHERE bytes=?',
      params: [new Uint8Array([7])]
    };
    await expect(
      f.db.withCommitGuard([bytes, { ...bytes, params: [new Uint8Array([9])] }], () =>
        f.db.query('SELECT 1')
      )
    ).rejects.toThrow('sqlite_compare_and_swap_failed');
    const typed: SqliteStatement = { ...f.guard, sql: "SELECT 1 WHERE typeof(?)='integer'" };
    await expect(
      f.db.withCommitGuard([typed, { ...typed, params: ['1'] }], () => f.db.query('SELECT 1'))
    ).rejects.toThrow('sqlite_compare_and_swap_failed');
  } finally {
    await f.cleanup();
  }
});

it('does not merge unknown reads or writes, or move a predicate across a write barrier', async () => {
  const f = await fixture();
  const send = vi.spyOn(Worker.prototype, 'postMessage');
  try {
    const unknown = { sql: 'SELECT CAST(random() AS TEXT)', expectRows: 1 };
    await f.db.withCommitGuard([unknown, unknown], () => f.db.query('SELECT 17'));
    const message = send.mock.calls.at(-1)![0] as { statements: SqliteStatement[] };
    expect(message.statements.filter((statement) => statement.sql === unknown.sql)).toHaveLength(2);
    const update = { sql: 'UPDATE policy SET allowed=allowed+1', expectRows: 1 };
    await f.db.withCommitGuard([update, update], () => f.db.query('SELECT 17'));
    expect((await f.db.query('SELECT allowed FROM policy')).rows).toEqual([{ allowed: 3 }]);
    await f.db.query('UPDATE policy SET allowed=1');
    for (const barrier of [
      { sql: 'UPDATE policy SET allowed=0', expectRows: 1 },
      { sql: 'UPDATE policy SET allowed=0;', script: true }
    ]) {
      await expect(
        f.db.withCommitGuard([f.guard, barrier, { ...f.guard }], () => f.db.query('SELECT 17'))
      ).rejects.toThrow('sqlite_compare_and_swap_failed');
      expect((await f.db.query('SELECT allowed FROM policy')).rows).toEqual([{ allowed: 1 }]);
    }
  } finally {
    send.mockRestore();
    await f.cleanup();
  }
});

it('retains the last read-consumer fence and snapshots mutable byte parameters', async () => {
  const f = await fixture();
  try {
    await expect(
      f.db.withReadConsumerGuard(async () => {
        const bytes = new Uint8Array([7]);
        await f.db.withCommitGuard(
          [{ ...f.guard, sql: 'SELECT 1 FROM policy WHERE bytes=?', params: [bytes] }],
          () => f.db.query('SELECT 1')
        );
        bytes[0] = 9;
        await f.db.withReadConsumerGuard(() =>
          f.db.withCommitGuard([f.guard, { ...f.guard }], () => f.db.query('SELECT 1'))
        );
        await f.db.query('UPDATE policy SET allowed=0');
      })
    ).rejects.toThrow('sqlite_compare_and_swap_failed');
    await f.db.query('SELECT 1');
  } finally {
    await f.cleanup();
  }
});

it('keys and dispatches the same snapshot when headroom validation yields', async () => {
  const f = await fixture();
  try {
    f.db.setWriteReservation(1);
    const bytes = new Uint8Array([7]);
    const guard = { ...f.guard, sql: 'SELECT 1 FROM policy WHERE bytes=?', params: [bytes] };
    const reading = f.db.withCommitGuard([guard, { ...guard }], () =>
      f.db.query('SELECT 42 AS answer')
    );
    bytes[0] = 9;
    expect((await reading).rows).toEqual([{ answer: 42 }]);
  } finally {
    await f.cleanup();
  }
});
