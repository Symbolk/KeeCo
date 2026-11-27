import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase, type SqliteStatement } from '@keeco/storage';
import {
  InMemoryDocumentStore,
  SqliteDocumentStore,
  documentDigest,
  type DocumentActor
} from '@keeco/document';

describe('SQLite document projection recovery at startup', () => {
  let root: string;
  let db: SqliteDatabase;
  let store: SqliteDocumentStore;
  const actor = { tenantId: newEntityId(), userId: newEntityId() };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'keeco-document-startup-'));
    db = await SqliteDatabase.open(join(root, 'index.sqlite'));
    store = new SqliteDocumentStore(db);
    await store.initialize();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await db?.close();
    await rm(root, { recursive: true, force: true });
  });

  async function legacyState(owner: DocumentActor, id: string, content: Uint8Array) {
    const legacy = new InMemoryDocumentStore();
    const digest = documentDigest(content);
    await legacy.commitBatch(owner, id, {
      expectedVersion: 0,
      revision: { id, version: 1, content, digest, format: 'text', sourceName: 'legacy.txt' },
      proposals: [],
      receipt: { key: 'save-1', digest, response: { version: 1 } }
    });
    return legacy.exportState();
  }
  const insert = (owner: DocumentActor, id: string, state: string): SqliteStatement => ({
    sql: 'INSERT INTO local_document_states(tenant_id,owner_user_id,document_id,revision,state,metadata) VALUES(?,?,?,1,?,NULL)',
    params: [owner.tenantId, owner.userId, id, state]
  });
  async function reopen() {
    await db.close();
    db = await SqliteDatabase.open(join(root, 'index.sqlite'));
    store = new SqliteDocumentStore(db);
  }

  it('restarts with individually readable legacy states whose combined size exceeds the IPC limit', async () => {
    const saved = [];
    for (let n = 0; n < 2; n++) {
      const id = newEntityId();
      const content = Buffer.alloc(3 * 1024 * 1024, 65 + n);
      const state = await legacyState(actor, id, content);
      await db.transaction([insert(actor, id, state)]);
      // Each state is a valid, individually readable legacy document.
      expect((await store.readDocument(actor, id, 1)).digest).toBe(documentDigest(content));
      saved.push({ id, content, stateDigest: documentDigest(Buffer.from(state)) });
    }
    const total = (await db.query('SELECT sum(length(state)) AS n FROM local_document_states'))
      .rows[0]!.n;
    expect(total).toBeGreaterThan(16 * 1024 * 1024);

    await reopen();
    await expect(store.initialize()).resolves.toBeUndefined();
    for (const document of saved) {
      const row = (
        await db.query(
          'SELECT state,revision,metadata FROM local_document_states WHERE document_id=?',
          [document.id]
        )
      ).rows[0]!;
      expect(row.revision).toBe(1);
      expect(documentDigest(Buffer.from(String(row.state)))).toBe(document.stateDigest);
      expect(JSON.parse(String(row.metadata))).toMatchObject({
        version: 1,
        sizeBytes: document.content.length
      });
      const restored = Buffer.from((await store.readDocument(actor, document.id, 1)).content);
      expect(restored.equals(document.content)).toBe(true);
      expect((await store.readReceipt(actor, document.id, 'save-1')).response).toEqual({
        version: 1
      });
    }
  }, 60_000);

  it('rebuilds more than the worker row limit across tenant and owner boundaries', async () => {
    const owners = [
      actor,
      { ...actor, userId: newEntityId() },
      { tenantId: newEntityId(), userId: newEntityId() }
    ];
    const templates = await Promise.all(
      owners.map(async (owner) => {
        const id = newEntityId();
        return { id, state: await legacyState(owner, id, Buffer.from('small')) };
      })
    );
    let batch: SqliteStatement[] = [];
    for (let n = 0; n < 10_001; n++) {
      const ownerIndex = n % owners.length;
      const template = templates[ownerIndex]!;
      const id = newEntityId();
      batch.push(insert(owners[ownerIndex]!, id, template.state.replaceAll(template.id, id)));
      if (batch.length === 500) {
        await db.transaction(batch);
        batch = [];
      }
    }
    if (batch.length) await db.transaction(batch);
    expect(
      (await db.query('SELECT sum(length(state)) AS n FROM local_document_states')).rows[0]!.n
    ).toBeLessThan(16 * 1024 * 1024);
    await reopen();
    await expect(store.initialize()).resolves.toBeUndefined();
    expect(
      (await db.query('SELECT count(*) AS n FROM local_document_states WHERE metadata IS NOT NULL'))
        .rows[0]!.n
    ).toBe(10_001);
    expect(
      (await db.query('SELECT count(*) AS n FROM document_sync_heads WHERE version=1')).rows[0]!.n
    ).toBe(10_001);
  }, 120_000);

  it('advances past rows without a revision and preserves existing projections', async () => {
    const empty = new InMemoryDocumentStore().exportState();
    const rows = Array.from({ length: 1_001 }, () => insert(actor, newEntityId(), empty));
    for (let n = 0; n < rows.length; n += 500) await db.transaction(rows.slice(n, n + 500));
    const id = newEntityId();
    await db.transaction([insert(actor, id, await legacyState(actor, id, Buffer.from('last')))]);
    const preserved = newEntityId();
    await db.transaction([insert(actor, preserved, empty)]);
    await db.query('UPDATE local_document_states SET metadata=? WHERE document_id=?', [
      '{"preserved":true}',
      preserved
    ]);
    await reopen();
    await store.initialize();
    expect(
      (await db.query('SELECT count(*) AS n FROM local_document_states WHERE metadata IS NULL'))
        .rows[0]!.n
    ).toBe(1_001);
    expect(
      JSON.parse(
        String(
          (await db.query('SELECT metadata FROM local_document_states WHERE document_id=?', [id]))
            .rows[0]!.metadata
        )
      )
    ).toMatchObject({ id, version: 1 });
    expect(
      (
        await db.query('SELECT metadata FROM local_document_states WHERE document_id=?', [
          preserved
        ])
      ).rows[0]!.metadata
    ).toBe('{"preserved":true}');
  }, 30_000);

  it('preserves committed pages and resumes after a later page transaction fails', async () => {
    const seed = newEntityId();
    const template = await legacyState(actor, seed, Buffer.from('preserved history'));
    // Just beyond one identity page, so failure follows durable progress.
    const ids = Array.from({ length: 131 }, () => newEntityId());
    await db.transaction(ids.map((id) => insert(actor, id, template.replaceAll(seed, id))));
    const transaction = db.transaction.bind(db);
    let pages = 0;
    const failure = vi.spyOn(db, 'transaction').mockImplementation(async (statements) => {
      if (
        statements.some((statement) =>
          statement.sql.startsWith('UPDATE local_document_states SET metadata=')
        ) &&
        ++pages === 2
      )
        throw new Error('injected projection page failure');
      return transaction(statements);
    });
    await expect(store.initialize()).rejects.toThrow('injected projection page failure');
    const partial = (
      await db.query('SELECT document_id,state,revision,metadata FROM local_document_states')
    ).rows;
    const committed = partial.filter((row) => row.metadata !== null);
    expect(committed.length).toBeGreaterThan(0);
    expect(committed.length).toBeLessThan(ids.length);
    for (const row of partial) {
      expect(row.state).toBe(template.replaceAll(seed, String(row.document_id)));
      expect(row.revision).toBe(1);
    }
    failure.mockRestore();

    // Resume from a real persisted database, not an in-memory recovery cursor.
    await reopen();
    await store.initialize();
    const repaired = (
      await db.query('SELECT document_id,state,revision,metadata FROM local_document_states')
    ).rows;
    expect(repaired).toHaveLength(ids.length);
    expect(repaired.every((row) => row.metadata !== null)).toBe(true);
    for (const row of repaired) {
      expect(row.state).toBe(template.replaceAll(seed, String(row.document_id)));
      expect(row.revision).toBe(1);
    }
    for (const row of committed)
      expect(repaired.find((current) => current.document_id === row.document_id)!.metadata).toBe(
        row.metadata
      );
    for (const id of [ids[0]!, ids.at(-1)!])
      expect((await store.readReceipt(actor, id, 'save-1')).response).toEqual({ version: 1 });
  });

  it('does not overwrite a projection published by a concurrent document save', async () => {
    const id = newEntityId();
    await db.transaction([insert(actor, id, await legacyState(actor, id, Buffer.from('before')))]);
    const query = db.query.bind(db);
    let saved = false;
    vi.spyOn(db, 'query').mockImplementation(async (sql, params = []) => {
      const result = await query(sql, params);
      if (
        !saved &&
        result.rows.some((row) => typeof row.state === 'string' && row.revision === 1)
      ) {
        saved = true;
        const content = Buffer.from('after');
        const digest = documentDigest(content);
        await store.commitBatch(actor, id, {
          expectedVersion: 1,
          revision: { id, version: 2, content, digest, format: 'text', sourceName: 'legacy.txt' },
          proposals: [],
          receipt: { key: 'save-2', digest, response: { version: 2 } }
        });
      }
      return result;
    });
    await store.initialize();
    expect(saved).toBe(true);
    const row = (
      await query('SELECT revision,metadata FROM local_document_states WHERE document_id=?', [id])
    ).rows[0]!;
    expect(row.revision).toBe(2);
    expect(JSON.parse(String(row.metadata))).toMatchObject({
      version: 2,
      digest: documentDigest(Buffer.from('after'))
    });
    expect((await store.readDocument(actor, id, 1)).digest).toBe(
      documentDigest(Buffer.from('before'))
    );
    expect((await store.readDocument(actor, id, 2)).digest).toBe(
      documentDigest(Buffer.from('after'))
    );
  });
});
