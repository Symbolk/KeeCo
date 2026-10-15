import { afterEach, expect, it } from 'vitest';
import { ComputeHost, OfficeService, type ReviewScope } from '@keeco/office';
import { InMemoryDocumentStore, type DocumentDraftSnapshot } from '@keeco/document';
import { isEntityId } from '@keeco/ids';

const actor = { tenantId: 'snapshot-tenant', userId: 'snapshot-owner' };
const hosts: ComputeHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
});
type View = {
  documentId: string;
  version: number;
  digest: string;
  snapshotId?: string;
  savedDigest?: string;
  draftSequence?: number;
  metadata?: { text?: string };
  proposalId?: string;
  proposalDigest?: string;
};

async function fixture() {
  const store = new InMemoryDocumentStore();
  const host = new ComputeHost();
  hosts.push(host);
  const service = new OfficeService({
    store,
    compute: (job, signal) => host.run(job, signal),
    installationAuthorizer: { authorize: async () => true },
    attachments: {
      read: async () => {
        throw Error('unused');
      },
      publish: async (_actor, id, name) => ({ id, name })
    }
  });
  const call = (operation: string, args: Record<string, unknown>, key: string) =>
    service.invoke(actor, operation, JSON.stringify(args), key) as Promise<View>;
  const document = await call('create', { title: '草稿.txt', format: 'text' }, 'create');
  const saved = await call(
    'transact',
    {
      documentId: document.documentId,
      baseVersion: document.version,
      baseDigest: document.digest,
      commands: [
        {
          type: 'patchSourceRange',
          startCharacter: 0,
          endCharacter: 1,
          expectedText: '\n',
          replacement: 'alpha beta'
        }
      ]
    },
    'save'
  );
  const input = {
    documentId: saved.documentId,
    baseVersion: saved.version,
    baseDigest: saved.digest,
    draftSequence: 7,
    commands: [
      {
        type: 'patchSourceRange',
        startCharacter: 0,
        endCharacter: 5,
        expectedText: 'alpha',
        replacement: 'draft'
      }
    ]
  };
  const snapshot = await call('snapshot', input, 'snapshot');
  const scope: ReviewScope = {
    documentId: saved.documentId,
    version: snapshot.version,
    digest: snapshot.digest,
    format: 'text',
    startCharacter: 0,
    endCharacter: 5,
    intent: 'preview',
    snapshotId: snapshot.snapshotId,
    savedDigest: saved.digest,
    draftSequence: 7
  };
  const context = {
    actor,
    installationId: 'session:test',
    callId: 'call',
    turnId: 'turn',
    source: 'model' as const,
    reviews: [scope]
  };
  const propose = () =>
    service.invokeWithContext(
      context,
      'propose',
      JSON.stringify({
        documentId: saved.documentId,
        snapshotId: snapshot.snapshotId,
        baseVersion: snapshot.version,
        baseDigest: snapshot.digest,
        commands: [
          {
            type: 'patchSourceRange',
            startCharacter: 0,
            endCharacter: 5,
            expectedText: 'draft',
            replacement: 'omega'
          }
        ]
      }),
      'propose'
    ) as Promise<View>;
  return { store, service, saved, snapshot, scope, context, call, input, propose };
}

it('materializes an immutable UUIDv7 draft without changing the saved revision or creating a proposal', async () => {
  const { store, saved, snapshot, call, input } = await fixture();
  expect(isEntityId(snapshot.snapshotId)).toBe(true);
  expect(snapshot.version).toBe(saved.version);
  expect(snapshot.savedDigest).toBe(saved.digest);
  expect(snapshot.digest).not.toBe(saved.digest);
  expect(await call('snapshot', input, 'snapshot')).toEqual(snapshot);
  expect((await store.readDocument(actor, saved.documentId, 0)).content.toString()).toBe(
    'alpha beta'
  );
  expect(await store.listProposals(actor, saved.documentId)).toHaveLength(0);
  const draft = await store.readDraftSnapshot(actor, saved.documentId, snapshot.snapshotId!);
  draft.content.fill(0);
  expect(
    (
      await store.readDraftSnapshot(actor, saved.documentId, snapshot.snapshotId!)
    ).content.toString()
  ).toBe('draft beta');
  await expect(
    store.readDraftSnapshot({ ...actor, userId: 'another' }, saved.documentId, snapshot.snapshotId!)
  ).rejects.toMatchObject({ code: 'document_not_found' });
});

it('allows sealed snapshot analysis, denies candidate creation for analysis, and forbids model allocation', async () => {
  const { service, saved, snapshot, scope, context, input } = await fixture();
  scope.intent = 'analysis';
  const view = (await service.invokeWithContext(
    context,
    'inspect',
    JSON.stringify({ documentId: saved.documentId, snapshotId: snapshot.snapshotId }),
    ''
  )) as View;
  expect(view.metadata?.text).toBe('draft');
  await expect(
    service.invokeWithContext(
      { ...context, reviews: undefined },
      'snapshot',
      JSON.stringify(input),
      'model-snapshot'
    )
  ).rejects.toMatchObject({ code: 'permission_denied' });
  await expect(
    service.invokeWithContext(
      { ...context, reviews: undefined },
      'inspect',
      JSON.stringify({ documentId: saved.documentId, snapshotId: snapshot.snapshotId }),
      ''
    )
  ).rejects.toMatchObject({ code: 'review_scope_denied' });
});

it('creates a snapshot-based suggestion without saving and commits the exact candidate only after matching human proof', async () => {
  const { store, saved, snapshot, propose, call } = await fixture();
  const proposal = await propose();
  expect((await store.readDocument(actor, saved.documentId, 0)).content.toString()).toBe(
    'alpha beta'
  );
  expect(
    (await store.readProposal(actor, saved.documentId, proposal.proposalId!)).content.toString()
  ).toBe('omega beta');
  const confirm = {
    documentId: saved.documentId,
    baseVersion: saved.version,
    baseDigest: saved.digest,
    proposalId: proposal.proposalId,
    proposalDigest: proposal.proposalDigest,
    snapshotId: snapshot.snapshotId,
    draftSequence: 7
  };
  await expect(
    call('confirm', { ...confirm, draftSequence: 8 }, 'wrong-sequence')
  ).rejects.toMatchObject({ code: 'version_conflict' });
  expect((await store.readDocument(actor, saved.documentId, 0)).version).toBe(saved.version);
  const committed = await call('confirm', confirm, 'confirm');
  expect(committed.version).toBe(saved.version + 1);
  expect((await store.readDocument(actor, saved.documentId, 0)).content.toString()).toBe(
    'omega beta'
  );
  expect(await call('confirm', confirm, 'confirm')).toEqual(committed);
});

it('keeps snapshot analysis pinned after a saved edit and refuses a stale snapshot write', async () => {
  const { store, service, saved, snapshot, scope, context, propose, call } = await fixture();
  await call(
    'transact',
    {
      documentId: saved.documentId,
      baseVersion: saved.version,
      baseDigest: saved.digest,
      commands: [
        {
          type: 'patchSourceRange',
          startCharacter: 0,
          endCharacter: 5,
          expectedText: 'alpha',
          replacement: 'human'
        }
      ]
    },
    'human'
  );
  scope.intent = 'analysis';
  const view = (await service.invokeWithContext(
    context,
    'inspect',
    JSON.stringify({ documentId: saved.documentId, snapshotId: snapshot.snapshotId }),
    ''
  )) as View;
  expect(view.metadata?.text).toBe('draft');
  scope.intent = 'preview';
  await expect(propose()).rejects.toMatchObject({ code: 'version_conflict' });
  expect((await store.readDocument(actor, saved.documentId, 0)).content.toString()).toBe(
    'human beta'
  );
});

it('rejects a suggestion while leaving both saved bytes and the immutable snapshot unchanged', async () => {
  const { store, saved, snapshot, propose, call } = await fixture();
  const proposal = await propose();
  await call(
    'reject',
    {
      documentId: saved.documentId,
      baseVersion: saved.version,
      baseDigest: saved.digest,
      proposalId: proposal.proposalId,
      proposalDigest: proposal.proposalDigest
    },
    'reject'
  );
  expect((await store.readDocument(actor, saved.documentId, 0)).content.toString()).toBe(
    'alpha beta'
  );
  expect(
    (
      await store.readDraftSnapshot(actor, saved.documentId, snapshot.snapshotId!)
    ).content.toString()
  ).toBe('draft beta');
});

it('partially accepts a snapshot source edit and binds the remaining Unicode patch to the committed version', async () => {
  const { store, service, saved, snapshot, scope, context, call } = await fixture();
  scope.endCharacter = 10;
  const proposal = (await service.invokeWithContext(
    context,
    'propose',
    JSON.stringify({
      documentId: saved.documentId,
      snapshotId: snapshot.snapshotId,
      baseVersion: saved.version,
      baseDigest: snapshot.digest,
      commands: [
        {
          type: 'patchSourceRange',
          startCharacter: 0,
          endCharacter: 5,
          expectedText: 'draft',
          replacement: 'Ω'
        },
        {
          type: 'patchSourceRange',
          startCharacter: 6,
          endCharacter: 10,
          expectedText: 'beta',
          replacement: 'done'
        }
      ]
    }),
    'partial-proposal'
  )) as View;
  const partial = (await call(
    'confirm',
    {
      documentId: saved.documentId,
      baseVersion: saved.version,
      baseDigest: saved.digest,
      proposalId: proposal.proposalId,
      proposalDigest: proposal.proposalDigest,
      snapshotId: snapshot.snapshotId,
      draftSequence: 7,
      acceptedPatchIndexes: [0]
    },
    'partial-confirm'
  )) as View & { continuationProposalId: string };
  expect((await store.readDocument(actor, saved.documentId, 0)).content.toString()).toBe('Ω beta');
  const continuation = await store.readProposal(
    actor,
    saved.documentId,
    partial.continuationProposalId
  );
  expect((continuation.metadata as { draftSnapshot?: unknown }).draftSnapshot).toBeUndefined();
  await call(
    'confirm',
    {
      documentId: saved.documentId,
      baseVersion: partial.version,
      baseDigest: partial.digest,
      proposalId: continuation.id,
      proposalDigest: continuation.digest
    },
    'finish-continuation'
  );
  expect((await store.readDocument(actor, saved.documentId, 0)).content.toString()).toBe('Ω done');
});

it('rolls back staged snapshots when the document transaction fails and refuses read-only snapshot writes', async () => {
  const { store, saved, snapshot } = await fixture();
  const source = await store.readDraftSnapshot(actor, saved.documentId, snapshot.snapshotId!);
  let staged: DocumentDraftSnapshot | undefined;
  await expect(
    store.transact(actor, saved.documentId, 'rollback', 'a'.repeat(64), async (tx) => {
      const { newEntityId } = await import('@keeco/ids');
      staged = { ...source, id: newEntityId() };
      await tx.saveDraftSnapshot!(staged);
      throw Error('rollback');
    })
  ).rejects.toThrow('rollback');
  await expect(store.readDraftSnapshot(actor, saved.documentId, staged!.id)).rejects.toMatchObject({
    code: 'document_not_found'
  });
  await expect(
    store.transact(actor, saved.documentId, '', '', async (tx) => tx.saveDraftSnapshot!(source))
  ).rejects.toMatchObject({ code: 'document_invalid' });
});
