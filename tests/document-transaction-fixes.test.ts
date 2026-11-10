import { describe, expect, test } from 'vitest';
import { InMemoryDocumentStore } from '../packages/document/src/memory.js';
import {
  documentDigest,
  DocumentError,
  type DocumentActor,
  type DocumentRevision
} from '../packages/document/src/types.js';

/**
 * Milestone 1 regression tests (P14-5b): the four independently reproduced
 * store defects plus the transaction invariants they exposed — staged atomic
 * commit with rollback, read-your-writes, read-only mutation rejection,
 * collision-free scope keys, returned-value ownership and lock release.
 */

const actorA: DocumentActor = { tenantId: 'tenant', userId: 'alice' };
const actorColliding: DocumentActor = { tenantId: 'tenant a', userId: 'b' };

async function createDocument(
  store: InMemoryDocumentStore,
  actor: DocumentActor,
  id: string,
  body = 'v1'
): Promise<void> {
  const content = Buffer.from(body, 'utf8');
  await store.commitBatch(actor, id, {
    expectedVersion: 0,
    revision: {
      id,
      version: 1,
      content,
      digest: documentDigest(content),
      format: 'text',
      sourceName: `${id}.txt`
    },
    proposals: [],
    receipt: { key: `create-${id}`, digest: documentDigest(content), response: { created: id } }
  });
}

describe('milestone 1: latest-version lookup is scope exact', () => {
  test('a sibling document whose id extends the prefix cannot pollute latest', async () => {
    const store = new InMemoryDocumentStore();
    await createDocument(store, actorA, 'doc');
    await createDocument(store, actorA, 'doc-extra');
    const latest = await store.readDocument(actorA, 'doc', 0);
    expect(latest.id).toBe('doc');
    expect(latest.version).toBe(1);
    await expect(store.readDocument(actorA, 'doc-extra', 0)).resolves.toMatchObject({
      id: 'doc-extra'
    });
  });

  test('scope keys with spaces cannot collide across actors or document ids', async () => {
    const store = new InMemoryDocumentStore();
    await createDocument(store, actorA, 'shared');
    // (tenant='tenant a', user='b') must not see (tenant='tenant', user='alice') data.
    await expect(store.readDocument(actorColliding, 'shared', 0)).rejects.toMatchObject({
      code: 'document_not_found'
    });
    // (tenant='tenant', user='a b') collides with ('tenant a', 'b') under plain
    // space concatenation; both must stay isolated from each other and from A.
    const actorSpaceUser: DocumentActor = { tenantId: 'tenant', userId: 'a b' };
    await expect(store.readDocument(actorSpaceUser, 'shared', 0)).rejects.toMatchObject({
      code: 'document_not_found'
    });
    await createDocument(store, actorColliding, 'theirs');
    await expect(store.readDocument(actorSpaceUser, 'theirs', 0)).rejects.toMatchObject({
      code: 'document_not_found'
    });
    await expect(store.readDocument(actorColliding, 'theirs', 0)).resolves.toMatchObject({
      id: 'theirs'
    });
    // document ids containing spaces stay distinct from id+version pairs.
    await createDocument(store, actorA, 'doc1 2');
    await expect(store.readDocument(actorA, 'doc1', 0)).rejects.toMatchObject({
      code: 'document_not_found'
    });
    await expect(store.readDocument(actorA, 'doc1 2', 0)).resolves.toMatchObject({ id: 'doc1 2' });
  });
});

describe('milestone 1: transact is atomic (commit then throw rolls back)', () => {
  test('a callback failure after tx.commit leaves no revision and no receipt', async () => {
    const store = new InMemoryDocumentStore();
    await createDocument(store, actorA, 'doc');
    const before = await store.readDocument(actorA, 'doc', 0);
    await expect(
      store.transact(actorA, 'doc', 'key-1', documentDigest(Buffer.from('in')), async (tx) => {
        await tx.commit({
          id: 'doc',
          version: 2,
          content: Buffer.from('v2'),
          digest: documentDigest(Buffer.from('v2')),
          format: 'text',
          sourceName: ''
        });
        throw new Error('boom after commit');
      })
    ).rejects.toThrow('boom after commit');
    // Rollback: version 2 must not exist, version 1 unchanged, retry is fresh.
    await expect(store.readDocument(actorA, 'doc', 2)).rejects.toMatchObject({
      code: 'document_not_found'
    });
    const after = await store.readDocument(actorA, 'doc', 0);
    expect(after.version).toBe(before.version);
    expect(after.digest).toBe(before.digest);
    const retried = await store.transact(
      actorA,
      'doc',
      'key-1',
      documentDigest(Buffer.from('in')),
      async (tx) => {
        expect(tx.current().version).toBe(1); // fresh attempt, not layered on the rolled-back write
        await tx.commit({
          id: 'doc',
          version: 2,
          content: Buffer.from('v2'),
          digest: documentDigest(Buffer.from('v2')),
          format: 'text',
          sourceName: ''
        });
        return 'ok';
      }
    );
    expect(retried).toBe('ok');
  });

  test('a commitBatch conflict after the revision rejects the whole batch', async () => {
    const store = new InMemoryDocumentStore();
    await createDocument(store, actorA, 'doc');
    const content = Buffer.from('v2');
    // Ghost proposal: the UPDATE branch requires an existing pending row with
    // full identity match; the batch must apply nothing, not just the revision.
    await expect(
      store.commitBatch(actorA, 'doc', {
        expectedVersion: 1,
        revision: {
          id: 'doc',
          version: 2,
          content,
          digest: documentDigest(content),
          format: 'text',
          sourceName: ''
        },
        proposals: [
          {
            id: 'ghost',
            baseVersion: 1,
            digest: documentDigest(content),
            content,
            metadata: {},
            status: 'committed'
          }
        ],
        receipt: { key: 'batch-1', digest: documentDigest(content), response: { ok: true } }
      })
    ).rejects.toMatchObject({ code: 'document_version_conflict' });
    await expect(store.readDocument(actorA, 'doc', 2)).rejects.toMatchObject({
      code: 'document_not_found'
    });
    await expect(store.readReceipt(actorA, 'doc', 'batch-1')).rejects.toMatchObject({
      code: 'document_not_found'
    });
    await expect(store.readProposal(actorA, 'doc', 'ghost')).rejects.toMatchObject({
      code: 'document_not_found'
    });
  });

  test('transactions read their own writes inside the callback', async () => {
    const store = new InMemoryDocumentStore();
    const result = await store.transact(
      actorA,
      'doc',
      'ryw',
      documentDigest(Buffer.from('ryw')),
      async (tx) => {
        expect(tx.current().version).toBe(0);
        await tx.commit({
          id: 'doc',
          version: 1,
          content: Buffer.from('first'),
          digest: documentDigest(Buffer.from('first')),
          format: 'text',
          sourceName: ''
        });
        expect(tx.current().version).toBe(1); // read-your-writes
        await tx.commit({
          id: 'doc',
          version: 2,
          content: Buffer.from('second'),
          digest: documentDigest(Buffer.from('second')),
          format: 'text',
          sourceName: ''
        });
        expect(tx.current().version).toBe(2);
        return 'two revisions';
      }
    );
    expect(result).toBe('two revisions');
    expect((await store.readDocument(actorA, 'doc', 0)).version).toBe(2);
    expect(Buffer.from((await store.readDocument(actorA, 'doc', 1)).content).toString('utf8')).toBe(
      'first'
    );
    expect(Buffer.from((await store.readDocument(actorA, 'doc', 2)).content).toString('utf8')).toBe(
      'second'
    );
  });

  test('tx.saveProposal is visible to tx.proposal/proposals before commit', async () => {
    const store = new InMemoryDocumentStore();
    await createDocument(store, actorA, 'doc');
    const seen: string[] = [];
    await store.transact(
      actorA,
      'doc',
      'propose-1',
      documentDigest(Buffer.from('p')),
      async (tx) => {
        await tx.saveProposal({
          id: 'prop-1',
          baseVersion: 1,
          digest: documentDigest(Buffer.from('proposal body')),
          content: Buffer.from('proposal body'),
          metadata: { why: 'test' },
          status: 'pending'
        });
        seen.push((await tx.proposal('prop-1')).id); // read-your-writes
        const listed = await tx.proposals();
        seen.push(...listed.map((item) => item.id));
        return { visible: seen.length };
      }
    );
    expect(seen).toContain('prop-1');
    await expect(store.readProposal(actorA, 'doc', 'prop-1')).resolves.toMatchObject({
      id: 'prop-1',
      status: 'pending'
    });
  });
});

describe('milestone 1: read-only transactions reject every mutation', () => {
  test('observe tx.commit is refused', async () => {
    const store = new InMemoryDocumentStore();
    await createDocument(store, actorA, 'doc');
    await expect(
      store.transact(actorA, 'doc', '', documentDigest(Buffer.from('observe')), async (tx) => {
        await tx.commit({
          id: 'doc',
          version: 2,
          content: Buffer.from('v2'),
          digest: documentDigest(Buffer.from('v2')),
          format: 'text',
          sourceName: ''
        });
        return 'nope';
      })
    ).rejects.toMatchObject({ code: 'document_invalid' });
    expect((await store.readDocument(actorA, 'doc', 0)).version).toBe(1);
  });

  test('observe tx.saveProposal is refused and nothing is persisted', async () => {
    const store = new InMemoryDocumentStore();
    await createDocument(store, actorA, 'doc');
    await expect(
      store.transact(actorA, 'doc', '', documentDigest(Buffer.from('observe')), async (tx) => {
        await tx.saveProposal({
          id: 'sneaky',
          baseVersion: 1,
          digest: documentDigest(Buffer.from('p')),
          content: Buffer.from('p'),
          metadata: {},
          status: 'pending'
        });
        return 'nope';
      })
    ).rejects.toMatchObject({ code: 'document_invalid' });
    await expect(store.readProposal(actorA, 'doc', 'sneaky')).rejects.toMatchObject({
      code: 'document_not_found'
    });
  });
});

describe('milestone 1: returned values are owned by the caller', () => {
  test('mutating a returned revision cannot rewrite stored history', async () => {
    const store = new InMemoryDocumentStore();
    await createDocument(store, actorA, 'doc', 'original');
    const revision: DocumentRevision = await store.readDocument(actorA, 'doc', 1);
    revision.content.set(new TextEncoder().encode('HACKED'));
    const reread = await store.readDocument(actorA, 'doc', 1);
    expect(Buffer.from(reread.content).toString('utf8')).toBe('original');
  });

  test('mutating a returned proposal or receipt cannot rewrite stored state', async () => {
    const store = new InMemoryDocumentStore();
    await createDocument(store, actorA, 'doc');
    await store.transact(
      actorA,
      'doc',
      'prop-key',
      documentDigest(Buffer.from('p')),
      async (tx) => {
        await tx.saveProposal({
          id: 'prop-own',
          baseVersion: 1,
          digest: documentDigest(Buffer.from('p body')),
          content: Buffer.from('p body'),
          metadata: { keep: true },
          status: 'pending'
        });
        return 'done';
      }
    );
    const proposal = await store.readProposal(actorA, 'doc', 'prop-own');
    proposal.content.set(new TextEncoder().encode('XXXX'));
    const rereadProposal = await store.readProposal(actorA, 'doc', 'prop-own');
    expect(Buffer.from(rereadProposal.content).toString('utf8')).toBe('p body');

    const receipt = await store.readReceipt(actorA, 'doc', 'create-doc');
    (receipt.response as { created: string }).created = 'tampered';
    const replayedReceipt = await store.readReceipt(actorA, 'doc', 'create-doc');
    expect(replayedReceipt.response).toMatchObject({ created: 'doc' });
  });

  test('idempotent replay returns a copy, and metadata timestamps are copies', async () => {
    const store = new InMemoryDocumentStore();
    await createDocument(store, actorA, 'doc');
    const first = await store.transact(
      actorA,
      'doc',
      'replay-key',
      documentDigest(Buffer.from('r')),
      async (tx) => {
        await tx.commit({
          id: 'doc',
          version: 2,
          content: Buffer.from('r2'),
          digest: documentDigest(Buffer.from('r2')),
          format: 'text',
          sourceName: ''
        });
        return { version: 2 };
      }
    );
    const second = await store.transact(
      actorA,
      'doc',
      'replay-key',
      documentDigest(Buffer.from('r')),
      async () => {
        throw new Error('replay must not run the callback');
      }
    );
    expect(second).toEqual(first);
    const meta = await store.readRevisionMetadata(actorA, 'doc', 1);
    const metaAgain = await store.readRevisionMetadata(actorA, 'doc', 1);
    expect(metaAgain.recordedAt).toEqual(meta.recordedAt);
    expect(metaAgain.recordedAt).not.toBe(meta.recordedAt);
    expect(new DocumentError('document_invalid', 'x') instanceof DocumentError).toBe(true);
  });
});

describe('milestone 1: per-document locks are released after settling', () => {
  test('the lock table does not accumulate one entry per document', async () => {
    const store = new InMemoryDocumentStore();
    for (let index = 0; index < 50; index += 1) {
      await createDocument(store, actorA, `doc-${index}`);
    }
    const exposed = store as unknown as { locks?: Map<string, unknown> };
    expect(exposed.locks).toBeInstanceOf(Map);
    expect(exposed.locks!.size).toBe(0);
    // Concurrent transactions on one scope still serialize.
    const order: number[] = [];
    await Promise.all([
      store.transact(actorA, 'doc-0', 'k1', documentDigest(Buffer.from('1')), async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push(1);
        return 'first';
      }),
      store.transact(actorA, 'doc-0', 'k2', documentDigest(Buffer.from('2')), async () => {
        order.push(2);
        return 'second';
      })
    ]);
    expect(order).toEqual([1, 2]);
    expect(exposed.locks!.size).toBe(0);
  });
});
