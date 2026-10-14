import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { PgDocumentStore, documentDigest, type DocumentDraftSnapshot } from '@keeco/document';

it('persists owner-bound immutable snapshots with receipt replay, rollback, expiry and a bounded live count in an isolated schema', async () => {
  const config = await loadConfig('.local/test-database.yaml');
  if (!config.database) throw Error('Dedicated TEST database required');
  const schema = `office_snapshots_${randomBytes(8).toString('hex')}`;
  const pool = createPool({ ...config.database, schema }, () => {});
  try {
    await pool.query(`CREATE SCHEMA "${schema}"`);
    for (const file of [
      '0026_document_authority.sql',
      '0257_document_identity_bindings.sql',
      '0258_document_draft_snapshots.sql',
      '0259_document_operations.sql'
    ])
      await pool.query(await readFile(`migrations/${file}`, 'utf8'));
    const store = new PgDocumentStore(pool),
      reopened = new PgDocumentStore(pool);
    await store.checkReady();
    const actor = { tenantId: newEntityId(), userId: newEntityId() };
    const id = newEntityId(),
      content = Buffer.from('saved content');
    await store.commitBatch(actor, id, {
      expectedVersion: 0,
      proposals: [],
      revision: {
        id,
        version: 1,
        content,
        digest: documentDigest(content),
        format: 'text',
        sourceName: 'draft.txt'
      },
      receipt: { key: 'base', digest: 'a'.repeat(64), response: { version: 1 } }
    });
    const snapshotContent = Buffer.from('draft content'),
      createdAt = new Date();
    const snapshot: DocumentDraftSnapshot = {
      id: newEntityId(),
      documentId: id,
      baseVersion: 1,
      baseDigest: documentDigest(content),
      draftSequence: 3,
      content: snapshotContent,
      digest: documentDigest(snapshotContent),
      format: 'text',
      sourceName: 'draft.txt',
      createdAt,
      expiresAt: new Date(createdAt.getTime() + 60 * 60 * 1000)
    };
    const receipt = await store.transact(actor, id, 'capture', 'b'.repeat(64), async (tx) => {
      await tx.saveDraftSnapshot!(snapshot);
      return { snapshotId: snapshot.id };
    });
    expect(
      await reopened.transact(actor, id, 'capture', 'b'.repeat(64), async () => {
        throw Error('must replay');
      })
    ).toEqual(receipt);
    expect((await reopened.readDraftSnapshot(actor, id, snapshot.id)).content.toString()).toBe(
      'draft content'
    );
    expect((await store.readDocument(actor, id, 0)).version).toBe(1);
    await expect(
      reopened.readDraftSnapshot({ ...actor, userId: newEntityId() }, id, snapshot.id)
    ).rejects.toMatchObject({ code: 'document_not_found' });
    const failed = { ...snapshot, id: newEntityId() };
    await expect(
      store.transact(actor, id, 'rollback', 'c'.repeat(64), async (tx) => {
        await tx.saveDraftSnapshot!(failed);
        throw Error('rollback');
      })
    ).rejects.toThrow('rollback');
    await expect(store.readDraftSnapshot(actor, id, failed.id)).rejects.toMatchObject({
      code: 'document_not_found'
    });
    await expect(
      store.transact(actor, id, '', '', async (tx) => tx.saveDraftSnapshot!(failed))
    ).rejects.toMatchObject({ code: 'document_invalid' });
    const expired = {
      ...snapshot,
      id: newEntityId(),
      createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      expiresAt: new Date(Date.now() - 60 * 60 * 1000)
    };
    await store.transact(actor, id, 'expired', 'd'.repeat(64), async (tx) => {
      await tx.saveDraftSnapshot!(expired);
      return {};
    });
    await expect(store.readDraftSnapshot(actor, id, expired.id)).rejects.toMatchObject({
      code: 'document_not_found'
    });
    for (let index = 0; index < 7; index++)
      await store.transact(actor, id, `capture-${index}`, 'e'.repeat(64), async (tx) => {
        await tx.saveDraftSnapshot!({ ...snapshot, id: newEntityId() });
        return {};
      });
    await expect(
      store.transact(actor, id, 'over-capacity', 'f'.repeat(64), async (tx) => {
        await tx.saveDraftSnapshot!({ ...snapshot, id: newEntityId() });
        return {};
      })
    ).rejects.toThrow('capacity reached');
    expect((await store.readDocument(actor, id, 0)).content.toString()).toBe('saved content');
  } finally {
    try {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      expect(
        (await pool.query('SELECT to_regnamespace($1) AS remaining', [schema])).rows[0].remaining
      ).toBeNull();
    } finally {
      await pool.end();
    }
  }
}, 20_000);
