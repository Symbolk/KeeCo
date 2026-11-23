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

  it('reports committed writes, including CTE writes, without reporting reads', async () => {
    root = await mkdtemp(join(tmpdir(), 'keeco-sqlite-commit-observer-'));
    db = await SqliteDatabase.open(join(root, 'state.sqlite'));
    const batches: string[][] = [];
    const stop = db.onCommit((statements) => {
      batches.push(statements.map(({ sql }) => sql));
    });

    await db.transaction([{ sql: 'CREATE TABLE records(id INTEGER PRIMARY KEY, value TEXT)' }]);
    await db.query('SELECT count(*) AS count FROM records');
    await db.query('INSERT INTO records(value) VALUES(?)', ['one']);
    await db.transaction([
      {
        sql: 'WITH next(value) AS (SELECT ?1) INSERT INTO records(value) SELECT value FROM next',
        params: ['two']
      }
    ]);
    expect(batches).toHaveLength(3);

    stop();
    await db.query('UPDATE records SET value=? WHERE id=1', ['updated']);
    expect(batches).toHaveLength(3);
  });
});
