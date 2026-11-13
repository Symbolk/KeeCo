import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDatabase } from '@keeco/storage';
import { expect, it } from 'vitest';
import { SqliteStatements } from '../packages/storage/dist/sqlite-statements.js';

function fixture(capacity = 128, maxBytes = 256 * 1024) {
  const db = new DatabaseSync(':memory:');
  let compiled = 0;
  const statements = new SqliteStatements(
    (sql) => {
      compiled++;
      return db.prepare(sql);
    },
    capacity,
    maxBytes
  );
  return {
    db,
    statements,
    compiled: () => compiled,
    close: () => {
      statements.clear();
      db.close();
    }
  };
}

it('resets worker statements after integer, row-limit and row-count failures', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-statement-worker-'));
  const db = await SqliteDatabase.open(join(directory, 'isolated.sqlite'));
  try {
    const integer = 'SELECT CAST(? AS INTEGER) AS value';
    await expect(db.query(integer, ['9007199254740992'])).rejects.toThrow(
      'sqlite_integer_out_of_range'
    );
    expect((await db.query(integer, ['7'])).rows).toEqual([{ value: 7 }]);
    const rows =
      'SELECT value FROM (WITH RECURSIVE n(value) AS (VALUES(1) UNION ALL SELECT value+1 FROM n WHERE value<?) SELECT value FROM n)';
    await expect(db.query(rows, [10001])).rejects.toThrow('sqlite_result_limit');
    expect((await db.query(rows, [2])).rows).toEqual([{ value: 1 }, { value: 2 }]);
    await expect(db.transaction([{ sql: integer, params: ['8'], expectRows: 0 }])).rejects.toThrow(
      'sqlite_compare_and_swap_failed'
    );
    expect((await db.query(integer, ['9'])).rows).toEqual([{ value: 9 }]);
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('compiles repeated SELECT once while reading current rows and current parameters on every call', () => {
  const f = fixture();
  try {
    f.db.exec(
      "CREATE TABLE grants(id TEXT PRIMARY KEY,allowed INTEGER); INSERT INTO grants VALUES('one',1),('two',0)"
    );
    const sql = 'SELECT allowed FROM grants WHERE id=?';
    expect(f.statements.prepare(sql).get('one')).toEqual({ allowed: 1 });
    expect(f.statements.prepare(sql).get('two')).toEqual({ allowed: 0 });
    // A missing parameter must never reuse the previous binding.
    expect(f.statements.prepare(sql).get()).toBeUndefined();
    f.db.exec("UPDATE grants SET allowed=0 WHERE id='one'");
    expect(f.statements.prepare(sql).get('one')).toEqual({ allowed: 0 });
    expect(f.compiled()).toBe(1);
  } finally {
    f.close();
  }
});

it('invalidates on non-SELECT operations and sees new schema columns and trigger effects', () => {
  const f = fixture();
  try {
    f.db.exec(
      'CREATE TABLE grants(allowed INTEGER); INSERT INTO grants VALUES(1); CREATE TABLE writes(id INTEGER); CREATE TRIGGER revoke AFTER INSERT ON writes BEGIN UPDATE grants SET allowed=0; END'
    );
    const sql = 'SELECT * FROM grants';
    const initial = f.statements.prepare(sql);
    expect(initial.get()).toEqual({ allowed: 1 });
    f.statements.prepare('ALTER TABLE grants ADD COLUMN revision INTEGER DEFAULT 2').run();
    const altered = f.statements.prepare(sql);
    expect(altered === initial).toBe(false);
    expect(altered.columns().map((column) => column.name)).toEqual(['allowed', 'revision']);
    expect(altered.get()).toEqual({ allowed: 1, revision: 2 });
    f.statements.prepare('INSERT INTO writes VALUES(?)').run(1);
    expect(f.statements.prepare(sql).get()).toEqual({ allowed: 0, revision: 2 });
    f.statements.clear();
    expect(f.statements.prepare(sql) === altered).toBe(false);
  } finally {
    f.close();
  }
});

it('evicts least-recently-used statements at its entry and SQL-byte limits', () => {
  const f = fixture(2, 64);
  try {
    const first = f.statements.prepare('SELECT 1'),
      second = f.statements.prepare('SELECT 2');
    expect(f.statements.prepare('SELECT 1') === first).toBe(true);
    f.statements.prepare('SELECT 3');
    expect(f.statements.prepare('SELECT 2') === second).toBe(false);
    const long = `SELECT 1 /*${'x'.repeat(80)}*/`;
    expect(f.statements.prepare(long) === f.statements.prepare(long)).toBe(false);
    const byteBound = `SELECT 1 /*${'x'.repeat(30)}*/`;
    const prior = f.statements.prepare(byteBound);
    f.statements.prepare(byteBound.replace('1', '2'));
    expect(f.statements.prepare(byteBound) === prior).toBe(false);
  } finally {
    f.close();
  }
});

it('rebinds blobs and can execute again after early iterator close or a parameter error', () => {
  const f = fixture();
  try {
    const blob = 'SELECT ? AS value';
    expect(f.statements.prepare(blob).get(new Uint8Array([1, 2]))?.value).toEqual(
      new Uint8Array([1, 2])
    );
    expect(f.statements.prepare(blob).get(null)).toEqual({ value: null });
    expect(() => f.statements.prepare(blob).get(1, 2)).toThrow();
    expect(f.statements.prepare(blob).get(3)).toEqual({ value: 3 });
    const rows = 'SELECT ? AS value UNION ALL SELECT 9';
    for (const row of f.statements.prepare(rows).iterate(4)) {
      expect(row).toEqual({ value: 4 });
      break;
    }
    expect(f.statements.prepare(rows).all(5)).toEqual([{ value: 5 }, { value: 9 }]);
    expect(f.compiled()).toBe(2);
  } finally {
    f.close();
  }
});

it('budgets binary Office archives by transported bytes and still rejects oversized results', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-blob-budget-'));
  const db = await SqliteDatabase.open(join(directory, 'isolated.sqlite'));
  try {
    const result = await db.query('SELECT zeroblob(?) AS content', [6 * 1024 * 1024]);
    expect((result.rows[0]?.['content'] as Uint8Array).byteLength).toBe(6 * 1024 * 1024);
    await expect(db.query('SELECT zeroblob(?) AS content', [17 * 1024 * 1024])).rejects.toThrow(
      'sqlite_result_limit'
    );
    await expect(
      db.query('SELECT zeroblob(?) AS a, zeroblob(?) AS b', [9 * 1024 * 1024, 9 * 1024 * 1024])
    ).rejects.toThrow('sqlite_result_limit');
    expect((await db.query('SELECT 1 AS ok')).rows[0]?.['ok']).toBe(1);
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
