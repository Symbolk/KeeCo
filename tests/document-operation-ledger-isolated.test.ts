import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { newEntityId, isEntityId } from '@keeco/ids';
import { PgDocumentStore, documentDigest, type DocumentRevision } from '@keeco/document';
it('persists operations and their single-revert relation atomically with revisions and receipts in an isolated TEST schema', async () => {
  const { database } = await loadConfig('.local/test-database.yaml');
  const daily = await loadConfig('config/local.yaml');
  if (!database) throw Error('Dedicated TEST database required');
  const testUrl = new URL(database.connectionString),
    dailyUrl = new URL(daily.database!.connectionString);
  if (testUrl.host === dailyUrl.host && testUrl.pathname === dailyUrl.pathname)
    throw Error('TEST database must be independent of the daily database');
  if (!['127.0.0.1', 'localhost'].includes(testUrl.hostname) || testUrl.port !== '55432')
    throw Error('Expected configured dedicated local TEST service');
  const schema = 'office_operations_' + randomBytes(8).toString('hex');
  const pool = createPool({ ...database, schema }, () => {});
  try {
    await pool.query(`CREATE SCHEMA "${schema}"`);
    for (const file of [
      '0026_document_authority.sql',
      '0257_document_identity_bindings.sql',
      '0258_document_draft_snapshots.sql',
      '0259_document_operations.sql'
    ])
      await pool.query(await readFile('migrations/' + file, 'utf8'));
    const store = new PgDocumentStore(pool),
      reopened = new PgDocumentStore(pool);
    await store.checkReady();
    const actor = { tenantId: newEntityId(), userId: newEntityId() },
      id = newEntityId();
    const revision = (version: number, text: string): DocumentRevision => ({
      id,
      version,
      content: Buffer.from(text),
      digest: documentDigest(Buffer.from(text)),
      format: 'text',
      sourceName: 'ledger.txt'
    });
    await store.commitBatch(actor, id, {
      expectedVersion: 0,
      revision: revision(1, 'before'),
      proposals: [],
      receipt: { key: 'initial', digest: 'a'.repeat(64), response: { version: 1 } }
    });
    const saved = await store.transact(actor, id, 'save', 'b'.repeat(64), async (tx) => {
      await tx.commit(revision(2, 'after'), {
        kind: 'transact',
        source: 'human',
        receiptKey: 'save',
        commands: [
          {
            type: 'patchSourceRange',
            startCharacter: 0,
            endCharacter: 6,
            expectedText: 'before',
            replacement: 'after'
          }
        ]
      });
      return tx.operationByVersion!(2);
    });
    expect(isEntityId((saved as { id: string }).id)).toBe(true);
    expect(await reopened.listOperations(actor, id)).toHaveLength(2);
    const op = (await reopened.listOperations(actor, id))[0]!;
    await expect(
      store.transact(actor, id, 'rollback', 'c'.repeat(64), async (tx) => {
        await tx.commit(revision(3, 'rolled back'), { kind: 'transact', source: 'human' });
        throw Error('rollback');
      })
    ).rejects.toThrow('rollback');
    expect((await reopened.readDocument(actor, id, 0)).version).toBe(2);
    expect(await reopened.listOperations(actor, id)).toHaveLength(2);
    const revert = async () =>
      store.transact(actor, id, 'inverse', 'd'.repeat(64), async (tx) => {
        await tx.commit(revision(3, 'before'), {
          kind: 'revert_operation',
          source: 'human',
          revertsOperationId: op.id,
          reversionDepth: 1
        });
        const row = await tx.operationByVersion!(3);
        return { ...row, createdAt: row!.createdAt.toISOString() };
      });
    expect(await revert()).toEqual(await revert());
    expect(await reopened.listOperations(actor, id)).toHaveLength(3);
    await expect(
      store.transact(actor, id, 'second inverse', 'e'.repeat(64), async (tx) => {
        await tx.commit(revision(4, 'before'), {
          kind: 'revert_operation',
          source: 'human',
          revertsOperationId: op.id
        });
        return {};
      })
    ).rejects.toMatchObject({ code: 'document_version_conflict' });
    await expect(
      reopened.readOperation({ ...actor, userId: newEntityId() }, id, op.id)
    ).rejects.toMatchObject({ code: 'document_not_found' });
    await expect(
      store.transact(actor, id, '', '', async (tx) => {
        await tx.commit(revision(4, 'no'));
        return {};
      })
    ).rejects.toMatchObject({ code: 'document_invalid' });
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    expect(
      (await pool.query('SELECT nspname FROM pg_namespace WHERE nspname=$1', [schema])).rows
    ).toHaveLength(0);
    await pool.end();
  }
});
