import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { FsObjectStore, SqliteDatabase } from '@keeco/storage';
import { DocumentContentStore, SqliteDocumentStore, documentDigest } from '@keeco/document';

describe('document files outside SQLite', () => {
  let root: string, db: SqliteDatabase, objects: FsObjectStore, store: SqliteDocumentStore;
  const actor = { tenantId: newEntityId(), userId: newEntityId() };
  let id: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'keeco-document-objects-'));
    db = await SqliteDatabase.open(join(root, 'index.sqlite'));
    objects = new FsObjectStore(join(root, 'objects'));
    store = new SqliteDocumentStore(db, new DocumentContentStore(objects));
    await store.initialize();
    id = newEntityId();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await db.close();
    await rm(root, { recursive: true, force: true });
  });
  const bytes = (version: number) => Buffer.alloc(512 * 1024, version);
  const write = (version: number) =>
    store.commitBatch(actor, id, {
      expectedVersion: version - 1,
      revision: {
        id,
        version,
        content: bytes(version),
        digest: documentDigest(bytes(version)),
        format: 'text',
        sourceName: 'large.txt'
      },
      proposals: [],
      receipt: {
        key: `save-${version}`,
        digest: documentDigest(bytes(version)),
        response: { version }
      }
    });
  const state = async () =>
    String(
      (await db.query('SELECT state FROM local_document_states WHERE document_id=?', [id])).rows[0]!
        .state
    );

  it('keeps multi-megabyte history outside SQL and reads only the requested version after restart', async () => {
    for (let v = 1; v <= 8; v++) await write(v);
    expect(Buffer.byteLength(await state())).toBeLessThan(10000);
    expect(await state()).not.toContain('"type":"Buffer"');
    expect(await objects.list('documents/')).toHaveLength(8);
    await db.close();
    db = await SqliteDatabase.open(join(root, 'index.sqlite'));
    store = new SqliteDocumentStore(db, new DocumentContentStore(objects));
    await store.initialize();
    const reads = vi.spyOn(objects, 'get');
    expect(Buffer.from((await store.readDocument(actor, id, 0)).content)).toEqual(bytes(8));
    expect(reads).toHaveBeenCalledTimes(1);
    expect(Buffer.from((await store.readDocument(actor, id, 1)).content)).toEqual(bytes(1));
    expect(await store.readReceipt(actor, id, 'save-8')).toMatchObject({
      response: { version: 8 }
    });
  });

  it('does not commit a revision or receipt when writing the file or committing the index fails', async () => {
    await write(1);
    const prior = await state();
    const put = vi.spyOn(objects, 'put').mockRejectedValueOnce(new Error('disk full'));
    await expect(write(2)).rejects.toThrow('disk full');
    expect(await state()).toBe(prior);
    put.mockRestore();
    const commit = vi
      .spyOn(db, 'transaction')
      .mockRejectedValueOnce(new Error('index commit failed'));
    await expect(write(2)).rejects.toThrow('index commit failed');
    commit.mockRestore();
    expect(await state()).toBe(prior);
    expect(Buffer.from((await store.readDocument(actor, id, 0)).content)).toEqual(bytes(1));
    await expect(store.readReceipt(actor, id, 'save-2')).rejects.toMatchObject({
      code: 'document_not_found'
    });
    // The orphan is safe to reuse after retry; rollback never deletes a shared immutable file.
    await write(2);
    expect((await store.readDocument(actor, id, 0)).version).toBe(2);
  });

  it('preserves legacy inline history until verified external files and indexes commit', async () => {
    await write(1);
    const index = JSON.parse(await state());
    index.revisions[0][1][0][1].content = bytes(1).toJSON();
    delete index.storage;
    await db.query('UPDATE local_document_states SET state=? WHERE document_id=?', [
      JSON.stringify(index),
      id
    ]);
    expect(Buffer.from((await store.readDocument(actor, id, 1)).content)).toEqual(bytes(1));
    await write(2);
    expect(await state()).not.toContain('"type":"Buffer"');
    expect(Buffer.from((await store.readDocument(actor, id, 1)).content)).toEqual(bytes(1));
  });

  it('checks handoff resource bytes before downloading a large version history', async () => {
    await write(1);
    const index = JSON.parse(await state());
    const revision = index.revisions[0][1][0][1];
    const time = index.revisionTimes[0][1][0][1];
    index.revisions[0][1] = Array.from({ length: 64 }, (_, n) => [
      n + 1,
      { ...revision, version: n + 1 }
    ]);
    index.revisionTimes[0][1] = Array.from({ length: 64 }, (_, n) => [n + 1, time]);
    await db.query('UPDATE local_document_states SET state=? WHERE document_id=?', [
      JSON.stringify(index),
      id
    ]);
    const reads = vi.spyOn(objects, 'get');
    await expect(store.authorityHandoff.snapshot(actor, id)).rejects.toThrow('material limit');
    expect(reads).not.toHaveBeenCalled();
  });

  it('rejects missing, corrupt and foreign references without reporting an empty document', async () => {
    await write(1);
    await write(2);
    const index = JSON.parse(await state());
    const first = index.revisions[0][1][0][1].content;
    await objects.put(first.key, Buffer.from('corrupt'));
    expect((await store.readDocument(actor, id, 0)).version).toBe(2);
    await expect(store.readDocument(actor, id, 1)).rejects.toThrow('integrity');
    await objects.delete(first.key);
    await expect(store.readDocument(actor, id, 1)).rejects.toThrow('integrity');
    await expect(
      new DocumentContentStore(objects).get({ ...actor, userId: newEntityId() }, id, first)
    ).rejects.toThrow('reference');
  });
});
