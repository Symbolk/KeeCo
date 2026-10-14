import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { isEntityId } from '@keeco/ids';
import {
  HostTokenSigner,
  InMemoryDocumentStore,
  PgDocumentStore,
  documentDigest,
  officeDocumentId,
  type DocumentStore
} from '@keeco/document';

const actor = { tenantId: 'tenant', userId: 'owner' };

async function identityContract(store: DocumentStore, reopened: DocumentStore = store) {
  const legacy = officeDocumentId(actor, 'request-1');
  const ids = await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      (index % 2 ? store : reopened).resolveDocumentIdentity!(actor, 'request:request-1', legacy)
    )
  );
  expect(new Set(ids).size).toBe(1);
  expect(isEntityId(ids[0])).toBe(true);
  expect(await reopened.resolveDocumentIdentity!(actor, 'request:request-1', legacy)).toBe(ids[0]);
  const another = await store.resolveDocumentIdentity!(
    { ...actor, userId: 'other' },
    'request:request-1',
    legacy
  );
  expect(isEntityId(another)).toBe(true);
  expect(another).not.toBe(ids[0]);

  // Preserve the complete historical record; alias discovery never migrates a
  // primary key or assigns a new identity to an already imported document.
  const legacyImported = officeDocumentId(actor, 'attachment:old-attachment');
  const content = Buffer.from('historical data');
  const digest = documentDigest(content);
  await store.commitBatch(actor, legacyImported, {
    expectedVersion: 0,
    revision: {
      id: legacyImported,
      version: 1,
      content,
      digest,
      format: 'text',
      sourceName: 'old.txt'
    },
    proposals: [],
    receipt: { key: 'legacy-seed', digest, response: {} }
  });
  expect(
    await reopened.resolveDocumentIdentity!(actor, 'attachment:old-attachment', legacyImported)
  ).toBe(legacyImported);
  expect((await reopened.readDocument(actor, legacyImported, 1)).content.equals(content)).toBe(
    true
  );
  expect((await reopened.readReceipt(actor, legacyImported, 'legacy-seed')).digest).toBe(digest);

  const signer = new HostTokenSigner('synthetic-isolated-host-key-32bytes', 60_000, {
    store: reopened
  });
  const token = await signer.issueInvocation({
    actor,
    installationId: 'local',
    turnId: 'turn',
    callId: 'call',
    operation: 'create',
    effect: 'write',
    idempotencyKey: 'request-1',
    arguments: '{"format":"text","title":"New"}',
    grants: []
  });
  expect(signer.resolveHostToken(token).invocation.documentId).toBe(ids[0]);
}

describe('Document owner-allocated UUIDv7 and historical references', () => {
  test('memory resolves concurrent aliases and preserves legacy history', async () => {
    await identityContract(new InMemoryDocumentStore());
  });
});

const pg = existsSync('.local/test-database.yaml') ? describe : describe.skip;
pg('Document identity in an isolated PostgreSQL schema', () => {
  test('two store instances share allocation and durable replay, then clean the schema', async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw new Error('Independent TEST database required');
    const schema = `office_identity_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...config.database, schema }, () => {});
    try {
      await pool.query(`CREATE SCHEMA "${schema}"`);
      await pool.query(await readFile('migrations/0026_document_authority.sql', 'utf8'));
      await pool.query(await readFile('migrations/0257_document_identity_bindings.sql', 'utf8'));
      await pool.query(await readFile('migrations/0258_document_draft_snapshots.sql', 'utf8'));
      await pool.query(await readFile('migrations/0259_document_operations.sql', 'utf8'));
      const store = new PgDocumentStore(pool);
      await store.checkReady();
      await identityContract(store, new PgDocumentStore(pool));
    } finally {
      try {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        const check = await pool.query('SELECT to_regnamespace($1) AS remaining', [schema]);
        expect(check.rows[0].remaining).toBeNull();
      } finally {
        await pool.end();
      }
    }
  });
});
