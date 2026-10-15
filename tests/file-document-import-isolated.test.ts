import { randomBytes, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { createBlankOfficeDocument } from '@keeco/office';
import { PgDocumentStore, documentTransactionLockKey } from '@keeco/document';
import { FileDocumentImporter } from '../apps/api/src/file-document-import.js';
import { PgFileCatalog } from '../apps/api/src/files.js';

const suite = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const actor = { tenantId: 'isolated-import', userId: 'owner' };
const schema = `office_import_${randomBytes(8).toString('hex')}`;
const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');
suite('human Office import in the dedicated TEST database', () => {
  let pool: Pool;
  let importer: FileDocumentImporter;
  let second: FileDocumentImporter;
  let catalog: PgFileCatalog;
  beforeAll(async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database || new URL(config.database.connectionString).port !== '55432')
      throw Error('Dedicated TEST database on 55432 required');
    pool = createPool({ ...config.database, schema }, () => {});
    await migrate(pool, resolve('migrations'), schema);
    importer = new FileDocumentImporter(pool);
    second = new FileDocumentImporter(pool);
    catalog = new PgFileCatalog(pool);
  }, 60000);
  afterAll(async () => {
    await Promise.all([importer?.dispose(), second?.dispose()]);
    if (pool) {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  });
  const input = (name: string, content = Buffer.from('original')) => ({
    name,
    content,
    parentId: null,
    mode: 'check',
    requestKey: `request:${name}`
  });

  it.each([
    ['docx', 'docx'],
    ['xlsx', 'xlsx'],
    ['pptx', 'pptx'],
    ['md', 'markdown'],
    ['txt', 'text']
  ] as const)(
    'imports original %s bytes and opens the same backend UUID',
    async (extension, format) => {
      const content = Buffer.from(createBlankOfficeDocument(format, 'Imported'));
      const result = await importer.importDocument(actor, input(`original.${extension}`, content));
      expect(result.id).toMatch(
        /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
      );
      const stored = await new PgDocumentStore(pool).readDocument(actor, result.id, 1);
      expect(stored.content).toEqual(content);
      expect(result.digest).toBe(sha256(content));
      expect((await catalog.get(actor, { kind: 'document', id: result.id })).name).toBe(
        `original.${extension}`
      );
    }
  );

  it('makes same-name decisions explicit and never merges equal bytes under different identities', async () => {
    const base = await importer.importDocument(actor, input('same.txt'));
    await expect(
      importer.importDocument(actor, { ...input('same.txt'), requestKey: 'collision' })
    ).rejects.toMatchObject({
      status: 409,
      details: {
        collisions: [expect.objectContaining({ id: base.id, version: 1, digest: base.digest })]
      }
    });
    const both = await importer.importDocument(actor, {
      ...input('same.txt'),
      mode: 'keep-both',
      requestKey: 'keep-both'
    });
    expect(both.id).not.toBe(base.id);
    expect(both.name).toBe('same - 副本.txt');
    expect((await new PgDocumentStore(pool).readDocument(actor, both.id, 1)).sourceName).toBe(
      both.name
    );
    const renamed = await importer.importDocument(actor, input('different-name.txt'));
    expect(renamed.id).not.toBe(base.id);
    expect(renamed.digest).toBe(base.digest);
    const replacement = await importer.importDocument(actor, {
      ...input('same.txt', Buffer.from('updated')),
      mode: 'replace',
      targetId: base.id,
      baseVersion: 1,
      baseDigest: base.digest,
      requestKey: 'replace'
    });
    expect(replacement).toMatchObject({ id: base.id, version: 2, replaced: true });
    const store = new PgDocumentStore(pool);
    expect(Buffer.from((await store.readDocument(actor, base.id, 1)).content).toString()).toBe(
      'original'
    );
    expect(Buffer.from((await store.readDocument(actor, base.id, 2)).content).toString()).toBe(
      'updated'
    );
    const unchanged = await importer.importDocument(actor, {
      ...input('same.txt', Buffer.from('updated')),
      mode: 'replace',
      targetId: base.id,
      baseVersion: 2,
      baseDigest: replacement.digest,
      requestKey: 'unchanged'
    });
    expect(unchanged.version).toBe(2);
  });

  it('replays concurrent and restarted requests once, rejecting changed request bodies', async () => {
    const request = input('receipt.txt');
    const responses = await Promise.all([
      importer.importDocument(actor, request),
      second.importDocument(actor, request)
    ]);
    expect(responses[1]).toEqual(responses[0]);
    expect(await second.importDocument(actor, request)).toEqual(responses[0]);
    await expect(
      second.importDocument(actor, { ...request, content: Buffer.from('changed') })
    ).rejects.toMatchObject({ status: 409 });
    const revisions = await pool.query(
      'SELECT version FROM document_revisions WHERE document_id=$1',
      [responses[0]!.id]
    );
    expect(revisions.rowCount).toBe(1);
  });

  it('rejects malformed bytes, false extensions, cancellation and inaccessible directories without orphan records', async () => {
    const before = await pool.query('SELECT count(*) AS count FROM document_revisions');
    for (const request of [
      input('broken.docx'),
      input('false.txt', Buffer.from(createBlankOfficeDocument('docx', 'false'))),
      input('empty.txt', Buffer.alloc(0))
    ])
      await expect(importer.importDocument(actor, request)).rejects.toThrow();
    const folder = await catalog.createFolder(actor, { name: 'Owned folder' });
    await expect(
      importer.importDocument(
        { ...actor, userId: 'other' },
        { ...input('denied.txt'), parentId: folder.id }
      )
    ).rejects.toMatchObject({ status: 404 });
    const abort = new AbortController();
    abort.abort();
    await expect(
      importer.importDocument(actor, input('cancelled.txt'), abort.signal)
    ).rejects.toMatchObject({ status: 409 });
    expect((await pool.query('SELECT count(*) AS count FROM document_revisions')).rows).toEqual(
      before.rows
    );
    expect(
      (
        await pool.query(
          'SELECT count(*)::int AS count FROM document_identity_bindings WHERE document_id NOT IN (SELECT document_id FROM document_revisions)'
        )
      ).rows[0].count
    ).toBe(0);
  });

  it('shares the Document save lock, refusing a stale replacement after a pending save commits', async () => {
    const base = await importer.importDocument(actor, input('concurrent.txt'));
    let entered!: () => void;
    const held = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = new PgDocumentStore(pool);
    const writer = store.transact(actor, base.id, 'manual-save', 'f'.repeat(64), async (tx) => {
      entered();
      await gate;
      const content = Buffer.from('human saved while import was waiting');
      await tx.commit(
        { ...tx.current(), version: 2, content, digest: sha256(content) },
        { kind: 'transact', source: 'human' }
      );
      return {};
    });
    await held;
    const replacement = importer.importDocument(actor, {
      ...input('concurrent.txt', Buffer.from('stale import')),
      mode: 'replace',
      targetId: base.id,
      baseVersion: 1,
      baseDigest: base.digest,
      requestKey: 'stale'
    });
    const observed = replacement.catch((error) => error);
    const key = documentTransactionLockKey(actor, base.id);
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const locks = await pool.query(
          "SELECT pid FROM pg_locks WHERE locktype='advisory' AND NOT granted AND classid::bigint=$1 AND objid::bigint=$2",
          [String((key >> 32n) & 0xffffffffn), String(key & 0xffffffffn)]
        );
        if (locks.rowCount) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(blocked).toBe(true);
    } finally {
      release();
    }
    await writer;
    expect(await observed).toMatchObject({ status: 409 });
    expect(Buffer.from((await store.readDocument(actor, base.id, 0)).content).toString()).toBe(
      'human saved while import was waiting'
    );
  });
});
