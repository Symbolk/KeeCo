import { afterEach, expect, it } from 'vitest';
import { InMemoryDocumentStore } from '@keeco/document';
import { isEntityId } from '@keeco/ids';
import { ComputeHost, OfficeService } from '@keeco/office';
const actor = { tenantId: 'operation-tenant', userId: 'operation-owner' };
const hosts: ComputeHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
});
type View = {
  documentId: string;
  version: number;
  digest: string;
  operationId: string;
  operation: { id: string; reversionDepth?: number };
  metadata: { text?: string };
  operations?: unknown[];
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
  let key = 0;
  const call = (
    operation: string,
    args: Record<string, unknown>,
    idempotencyKey = `operation-${key++}`
  ) => service.invoke(actor, operation, JSON.stringify(args), idempotencyKey) as Promise<View>;
  const created = await call('create', { format: 'text', title: '操作.txt' });
  const save = (base: View, commands: unknown[]) =>
    call('transact', {
      documentId: base.documentId,
      baseVersion: base.version,
      baseDigest: base.digest,
      commands
    });
  const undo = (base: View, id: string, key?: string) =>
    call(
      'undo',
      {
        documentId: base.documentId,
        baseVersion: base.version,
        baseDigest: base.digest,
        operationId: id
      },
      key
    );
  return { store, service, call, created, save, undo };
}
const patch = (start: number, end: number, expectedText: string, replacement: string) => ({
  type: 'patchSourceRange',
  startCharacter: start,
  endCharacter: end,
  expectedText,
  replacement
});
it('commits an immutable UUIDv7 operation with its revision, exposes read-only evidence and replays the same reversal receipt', async () => {
  const { store, call, created, save, undo } = await fixture();
  const saved = await save(created, [patch(0, 1, '\n', 'alpha')]);
  expect(isEntityId(saved.operationId)).toBe(true);
  const operation = await store.readOperation(actor, saved.documentId, saved.operationId);
  expect(operation).toMatchObject({
    baseVersion: 1,
    resultVersion: 2,
    kind: 'transact',
    source: 'human',
    commands: [patch(0, 1, '\n', 'alpha')]
  });
  (operation.commands as unknown[])?.splice(0);
  expect(
    (await store.readOperation(actor, saved.documentId, saved.operationId)).commands
  ).toHaveLength(1);
  const queried = await call('getoperation', {
    documentId: saved.documentId,
    operationId: saved.operationId
  });
  expect(queried.operation.id).toBe(saved.operationId);
  const reverted = await undo(saved, saved.operationId, 'undo-once');
  expect(reverted.metadata.text).toBe('\n');
  expect(await undo(saved, saved.operationId, 'undo-once')).toEqual(reverted);
  expect(
    await call('getoperation', { documentId: saved.documentId, requestKey: 'undo-once' })
  ).toEqual(reverted);
  await expect(
    call('getoperation', { documentId: saved.documentId, requestKey: 'missing-receipt' })
  ).rejects.toThrow();
  await expect(
    call('getoperation', {
      documentId: saved.documentId,
      requestKey: 'undo-once',
      operationId: saved.operationId
    })
  ).rejects.toThrow();
  expect((await store.listOperations(actor, saved.documentId)).length).toBe(3);
  const fresh = new OfficeService({
    store,
    compute: (job, signal) => hosts[0]!.run(job, signal),
    installationAuthorizer: { authorize: async () => true },
    attachments: {
      read: async () => {
        throw Error();
      },
      publish: async (_actor, id, name) => ({ id, name })
    }
  });
  const redo = (await fresh.invoke(
    actor,
    'undo',
    JSON.stringify({
      documentId: reverted.documentId,
      baseVersion: reverted.version,
      baseDigest: reverted.digest,
      operationId: reverted.operationId
    }),
    'redo-after-restart'
  )) as View;
  expect(redo.metadata.text).toBe('alpha');
  expect(redo.operation.reversionDepth).toBe(2);
  await expect(
    store.readOperation({ ...actor, userId: 'other' }, saved.documentId, saved.operationId)
  ).rejects.toMatchObject({ code: 'document_not_found' });
});
it('reverses an entire Unicode group while preserving later independent edits and remapping a shifted anchor', async () => {
  const { created, save, undo } = await fixture();
  const base = await save(created, [patch(0, 1, '\n', 'A😀B--Z')]);
  const grouped = await save(base, [patch(1, 2, '😀', 'X'), patch(3, 5, '--', '==')]);
  const later = await save(grouped, [patch(0, 1, 'A', 'prefixA'), patch(5, 6, 'Z', 'last')]);
  const reverted = await undo(later, grouped.operationId);
  expect(reverted.metadata.text).toBe('prefixA😀B--last');
});
it('rejects overlapping later changes, repeated reversals, missing IDs and stale restore baselines without writing', async () => {
  const { store, created, save, undo, call } = await fixture();
  const base = await save(created, [patch(0, 1, '\n', 'abcdef')]);
  const changed = await save(base, [patch(1, 3, 'bc', 'XX')]);
  const later = await save(changed, [patch(1, 2, 'X', 'Y')]);
  await expect(undo(later, changed.operationId)).rejects.toMatchObject({
    code: 'version_conflict'
  });
  expect((await store.readDocument(actor, later.documentId, 0)).digest).toBe(later.digest);
  await expect(
    call('undo', {
      documentId: later.documentId,
      baseVersion: later.version,
      baseDigest: later.digest
    })
  ).rejects.toMatchObject({ code: 'invalid_request' });
  await expect(
    call('restoreversion', {
      documentId: later.documentId,
      baseVersion: base.version,
      baseDigest: base.digest,
      targetVersion: 1
    })
  ).rejects.toMatchObject({ code: 'version_conflict' });
  const restore = await call('restoreversion', {
    documentId: later.documentId,
    baseVersion: later.version,
    baseDigest: later.digest,
    targetVersion: base.version
  });
  expect(restore.metadata.text).toBe('abcdef');
  expect((await store.readOperation(actor, restore.documentId, restore.operationId)).kind).toBe(
    'restore_revision'
  );
});
