import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';

describe('SQLite commit observers', () => {
  let root: string | undefined;
  let db: SqliteDatabase | undefined;

  afterEach(async () => {
    await db?.close();
    if (root) await rm(root, { recursive: true, force: true });
  });

  const open = async () => {
    root = await mkdtemp(join(tmpdir(), 'keeco-sqlite-commit-observer-'));
    db = await SqliteDatabase.open(join(root, 'state.sqlite'));
    return db;
  };

  it('reports committed writes, including CTE writes, without reporting reads', async () => {
    const database = await open();
    const batches: string[][] = [];
    const stop = database.onCommit((statements) => {
      batches.push(statements.map(({ sql }) => sql));
    });

    await database.transaction([
      { sql: 'CREATE TABLE records(id INTEGER PRIMARY KEY, value TEXT)' }
    ]);
    await database.query('SELECT count(*) AS count FROM records');
    await database.query('INSERT INTO records(value) VALUES(?)', ['one']);
    await database.transaction([
      {
        sql: 'WITH next(value) AS (SELECT ?1) INSERT INTO records(value) SELECT value FROM next',
        params: ['two']
      }
    ]);
    expect(batches).toHaveLength(3);

    stop();
    await database.query('UPDATE records SET value=? WHERE id=1', ['updated']);
    expect(batches).toHaveLength(3);
  });

  it('classifies commented writes and PRAGMA writes, but not reads', async () => {
    const database = await open();
    const batches: string[] = [];
    const stop = database.onCommit((statements) => {
      batches.push(...statements.map(({ sql }) => sql));
    });

    await database.query('CREATE TABLE judged(id INTEGER PRIMARY KEY, value TEXT)');
    batches.length = 0;

    await database.query("WITH t(x) AS (SELECT 'update') SELECT x FROM t");
    await database.query('PRAGMA user_version');
    expect(batches).toEqual([]);

    await database.query('-- a leading comment\nUPDATE judged SET value=? WHERE id=?', ['x', 0]);
    await database.query('/* stored */ PRAGMA user_version = 3');
    expect(batches).toEqual([
      '-- a leading comment\nUPDATE judged SET value=? WHERE id=?',
      '/* stored */ PRAGMA user_version = 3'
    ]);
    stop();
  });

  it('does not report a rolled-back transaction', async () => {
    const database = await open();
    const batches: string[][] = [];
    const stop = database.onCommit((statements) => {
      batches.push(statements.map(({ sql }) => sql));
    });

    await database.query('CREATE TABLE unique_rows(id INTEGER PRIMARY KEY)');
    batches.length = 0;

    await expect(
      database.transaction([
        { sql: 'INSERT INTO unique_rows(id) VALUES(1)' },
        { sql: 'INSERT INTO unique_rows(id) VALUES(1)' }
      ])
    ).rejects.toThrow();
    expect(batches).toEqual([]);
    stop();
  });

  it('isolates throwing observers and swallows async rejections', async () => {
    const database = await open();
    const seen: string[] = [];
    database.onCommit(() => {
      throw new Error('sync observer failure');
    });
    database.onCommit(async () => {
      throw new Error('async observer failure');
    });
    database.onCommit(() => {
      seen.push('after');
    });

    await expect(
      database.query('CREATE TABLE observed(id INTEGER PRIMARY KEY)')
    ).resolves.toBeDefined();
    expect(seen).toEqual(['after']);
    // Let the rejected observer settle; an unhandled rejection fails this run.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

  it('runs observers outside the committing lifecycle fence', async () => {
    const database = await open();
    let settle!: (error?: unknown) => void;
    const observed = new Promise<unknown>((resolve) => {
      settle = resolve;
    });
    const stop = database.onCommit(() => {
      void (async () => {
        // Wait past the writer's scope so its fence is already revoked.
        await new Promise((resolve) => setTimeout(resolve, 0));
        try {
          await database!.query('SELECT 1');
          settle(undefined);
        } catch (error) {
          settle(error);
        }
      })();
    });
    const lifecycle = {
      active: true,
      onDispose: () => () => {}
    };

    await database.withLifecycleCommitGuard(lifecycle, () =>
      database!.transaction([
        { sql: 'CREATE TABLE fenced(id INTEGER PRIMARY KEY)' },
        { sql: 'INSERT INTO fenced(id) VALUES(1)' }
      ])
    );
    await expect(observed).resolves.toBeUndefined();
    stop();
  });
});
