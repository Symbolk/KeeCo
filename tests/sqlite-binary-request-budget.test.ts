import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';

it('counts structured-clone BLOB bytes while preserving the total request ceiling and guards', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-blob-budget-'));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  try {
    await db.query('CREATE TABLE blobs (bytes BLOB)');
    const bytes = new Uint8Array(512 * 1024).fill(127);
    for (const value of [bytes, Buffer.from(bytes)]) {
      await db.query('INSERT INTO blobs VALUES (?)', [value]);
    }
    expect((await db.query('SELECT length(bytes) AS size FROM blobs')).rows).toEqual([
      { size: bytes.byteLength },
      { size: bytes.byteLength }
    ]);
    const requestLimit = 32 * 1024 * 1024;
    await expect(
      db.query('INSERT INTO blobs VALUES (?)', [new Uint8Array(requestLimit)])
    ).rejects.toThrow('sqlite_request_limit');
    await expect(
      db.query('INSERT INTO blobs VALUES (?)', ['x'.repeat(requestLimit)])
    ).rejects.toThrow('sqlite_request_limit');
    await expect(
      db.withCommitGuard(
        [
          {
            sql: 'SELECT 1 WHERE ? IS NOT NULL',
            params: ['x'.repeat(requestLimit - 256 * 1024)],
            expectRows: 1
          }
        ],
        () => db.query('INSERT INTO blobs VALUES (?)', [bytes])
      )
    ).rejects.toThrow('sqlite_request_limit');
    expect((await db.query('SELECT count(*) AS count FROM blobs')).rows).toEqual([{ count: 2 }]);
    // Nested serialized evidence remains a string on the worker wire. JSON
    // backslashes must not double-charge a valid 17 MiB durable intent.
    const nested = '\\'.repeat(17 * 1024 * 1024);
    await db.transaction([{ sql: 'INSERT INTO blobs VALUES (?)', params: [nested] }]);
    expect(
      (
        await db.query(
          "SELECT length(bytes) AS size, replace(bytes, char(92), '') AS other FROM blobs ORDER BY rowid DESC LIMIT 1"
        )
      ).rows
    ).toEqual([{ size: nested.length, other: '' }]);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
