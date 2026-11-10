import { expect, it, vi } from 'vitest';
import { InMemoryDocumentStore, documentDigest } from '@keeco/document';
import { newEntityId } from '@keeco/ids';
import { DocumentStoreRevisionSource } from '@keeco/execution-plane';
it('describes exact owned revision metadata without loading its bytes', async () => {
  const store = new InMemoryDocumentStore(),
    actor = { tenantId: newEntityId(), userId: newEntityId() },
    id = newEntityId();
  const content = Buffer.from('private body');
  await store.commitBatch(actor, id, {
    expectedVersion: 0,
    revision: {
      id,
      version: 1,
      content,
      digest: documentDigest(content),
      format: 'text',
      sourceName: 'note.txt'
    },
    proposals: [],
    receipt: { key: 'create', digest: documentDigest(content), response: {} }
  });
  const read = vi
    .spyOn(store, 'readDocument')
    .mockRejectedValue(new Error('body must not be read'));
  const source = new DocumentStoreRevisionSource(store);
  await expect(
    source.describe({
      tenantId: actor.tenantId,
      ownerUserId: actor.userId,
      documentId: id,
      version: 1
    })
  ).resolves.toEqual({
    digest: documentDigest(content),
    contentLength: content.length,
    sourceName: 'note.txt',
    format: 'text'
  });
  expect(read).not.toHaveBeenCalled();
  expect(
    await source.describe({
      tenantId: actor.tenantId,
      ownerUserId: newEntityId(),
      documentId: id,
      version: 1
    })
  ).toBeNull();
});

it('does not fall back to body reads when guarded metadata facts are unavailable', async () => {
  const store = new InMemoryDocumentStore();
  vi.spyOn(store, 'readRevisionMetadata').mockResolvedValue({
    actor: { tenantId: newEntityId(), userId: newEntityId() },
    documentId: newEntityId(),
    version: 1,
    digest: 'original',
    recordedAt: new Date()
  });
  const read = vi
    .spyOn(store, 'readDocument')
    .mockRejectedValue(new Error('private body must not be read'));
  const source = new DocumentStoreRevisionSource(store, true);
  await expect(
    source.describe({
      tenantId: newEntityId(),
      ownerUserId: newEntityId(),
      documentId: newEntityId(),
      version: 1
    })
  ).rejects.toThrow('document_revision_metadata_unavailable');
  expect(read).not.toHaveBeenCalled();
});
