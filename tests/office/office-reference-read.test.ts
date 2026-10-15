import { afterEach, expect, it } from 'vitest';
import { ComputeHost, OfficeService } from '@keeco/office';
import { InMemoryDocumentStore } from '@keeco/document';
import type { SessionDocumentReference } from '@keeco/contracts';
import { scopedOfficeMetadata } from '../../packages/office/src/scoped-view.js';

const actor = { tenantId: 'reference-tenant', userId: 'reference-owner' };
const hosts: ComputeHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
});
type View = {
  documentId: string;
  version: number;
  digest: string;
  format: 'text' | 'docx' | 'xlsx' | 'pptx';
  snapshotId?: string;
  savedDigest?: string;
  metadata: Record<string, unknown>;
  referenceKind?: string;
  historical?: boolean;
  currentVersion?: number;
  referenceCoverage?: {
    complete: boolean;
    nextOffset?: number;
    window?: {
      sheetId: string;
      rowStart: number;
      columnStart: number;
      rowCount: number;
      columnCount: number;
    };
  };
};
async function fixture(format: View['format'] = 'text') {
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
  let serial = 0;
  const call = (operation: string, args: Record<string, unknown>) =>
    service.invoke(
      actor,
      operation,
      JSON.stringify(args),
      `reference-${serial++}`
    ) as Promise<View>;
  const created = await call('create', { title: `引用.${format}`, format });
  const reference = (
    view: View,
    location: Record<string, unknown> = {}
  ): SessionDocumentReference => ({
    annotations: [],
    intent: 'analysis',
    selection: {
      documentId: view.documentId,
      version: view.version,
      digest: view.digest,
      format,
      name: `引用.${format}`,
      label: '引用范围',
      ...location
    }
  });
  return { store, service, call, created, reference };
}

it('reads the exact historical citation and never commits, even when the saved head changes', async () => {
  const { store, call, created, reference } = await fixture();
  const saved = await call('transact', {
    documentId: created.documentId,
    baseVersion: created.version,
    baseDigest: created.digest,
    commands: [
      {
        type: 'patchSourceRange',
        startCharacter: 0,
        endCharacter: 1,
        expectedText: '\n',
        replacement: 'A😀B private'
      }
    ]
  });
  const cited = reference(saved, { startCharacter: 1, endCharacter: 3 });
  const latest = await call('transact', {
    documentId: saved.documentId,
    baseVersion: saved.version,
    baseDigest: saved.digest,
    commands: [
      {
        type: 'patchSourceRange',
        startCharacter: 0,
        endCharacter: 3,
        expectedText: 'A😀B',
        replacement: 'current'
      }
    ]
  });
  const view = await call('readreference', { documentId: saved.documentId, reference: cited });
  expect(view).toMatchObject({
    version: saved.version,
    digest: saved.digest,
    currentVersion: latest.version,
    historical: true,
    referenceKind: 'saved',
    metadata: { text: '😀B' },
    referenceCoverage: { complete: true }
  });
  expect((await store.readDocument(actor, saved.documentId, 0)).version).toBe(latest.version);
  expect(await store.listProposals(actor, saved.documentId)).toHaveLength(0);
  await expect(
    call('readreference', {
      documentId: saved.documentId,
      reference: { ...cited, selection: { ...cited.selection, digest: 'f'.repeat(64) } }
    })
  ).rejects.toMatchObject({ code: 'review_scope_denied' });
});

it('reads sealed draft bytes after a later save and rejects mismatched proof, foreign owners and model self-authorization', async () => {
  const { store, service, call, created, reference } = await fixture();
  const snapshot = await call('snapshot', {
    documentId: created.documentId,
    baseVersion: created.version,
    baseDigest: created.digest,
    draftSequence: 9,
    commands: [
      {
        type: 'patchSourceRange',
        startCharacter: 0,
        endCharacter: 1,
        expectedText: '\n',
        replacement: 'draft😀'
      }
    ]
  });
  const cited = {
    ...reference(snapshot, { startCharacter: 0, endCharacter: 6 }),
    snapshotId: snapshot.snapshotId!,
    savedDigest: created.digest,
    draftSequence: 9
  };
  const latest = await call('transact', {
    documentId: created.documentId,
    baseVersion: created.version,
    baseDigest: created.digest,
    commands: [
      {
        type: 'patchSourceRange',
        startCharacter: 0,
        endCharacter: 1,
        expectedText: '\n',
        replacement: 'saved'
      }
    ]
  });
  const args = { documentId: created.documentId, reference: cited };
  expect(await call('readreference', args)).toMatchObject({
    version: created.version,
    currentVersion: latest.version,
    referenceKind: 'draft',
    metadata: { text: 'draft😀' }
  });
  await expect(
    call('readreference', { ...args, reference: { ...cited, draftSequence: 10 } })
  ).rejects.toMatchObject({ code: 'review_scope_denied' });
  await expect(
    service.invoke({ ...actor, userId: 'other-owner' }, 'readreference', JSON.stringify(args), '')
  ).rejects.toMatchObject({ code: 'not_found' });
  await expect(
    service.invokeWithContext(
      { actor, installationId: 'test', callId: 'test', source: 'model' },
      'readreference',
      JSON.stringify(args),
      ''
    )
  ).rejects.toMatchObject({ code: 'permission_denied' });
  expect((await store.readDocument(actor, created.documentId, 0)).digest).toBe(latest.digest);
});

it('paginates a Unicode source range without exposing text outside that range', async () => {
  const { call, created, reference } = await fixture();
  const text = 'PRIVATE' + '😀'.repeat(16003) + 'SECRET';
  const saved = await call('transact', {
    documentId: created.documentId,
    baseVersion: created.version,
    baseDigest: created.digest,
    commands: [
      {
        type: 'patchSourceRange',
        startCharacter: 0,
        endCharacter: 1,
        expectedText: '\n',
        replacement: text
      }
    ]
  });
  const cited = reference(saved, { startCharacter: 7, endCharacter: 16010 });
  const first = await call('readreference', { documentId: saved.documentId, reference: cited });
  expect(first.metadata['text']).toBe('😀'.repeat(16000));
  expect(first.referenceCoverage).toMatchObject({ complete: false, nextOffset: 16000 });
  const last = await call('readreference', {
    documentId: saved.documentId,
    reference: cited,
    offset: 16000
  });
  expect(last.metadata['text']).toBe('😀'.repeat(3));
  expect(last.referenceCoverage).toMatchObject({ complete: false });
  expect(last.referenceCoverage?.nextOffset).toBeUndefined();
  await expect(
    call('readreference', { documentId: saved.documentId, reference: cited, offset: 16003 })
  ).rejects.toMatchObject({ code: 'invalid_request' });
});

it('views whole workbooks and tiled ranges with explicit coverage and no cells outside the citation', async () => {
  const { call, created, reference } = await fixture('xlsx');
  const inspected = await call('inspect', { documentId: created.documentId });
  const sheets = inspected.metadata['sheets'] as { sheetId: string }[];
  const sheetId = sheets[0]!.sheetId;
  const saved = await call('transact', {
    documentId: created.documentId,
    baseVersion: created.version,
    baseDigest: created.digest,
    commands: [
      { type: 'setTableCell', sheetId, cell: 'A1', value: 'outside' },
      { type: 'setTableCell', sheetId, cell: 'C2', value: 'inside' },
      { type: 'setTableCell', sheetId, cell: 'W52', value: 'last' }
    ]
  });
  const cited = reference(saved, { sheetId, range: 'C2:W52' });
  const first = await call('readreference', { documentId: saved.documentId, reference: cited });
  expect(first.referenceCoverage).toMatchObject({
    complete: false,
    nextOffset: 1,
    window: { rowStart: 2, columnStart: 3, rowCount: 50, columnCount: 20 }
  });
  expect(JSON.stringify(first.metadata)).toContain('inside');
  expect(JSON.stringify(first.metadata)).not.toContain('outside');
  const last = await call('readreference', {
    documentId: saved.documentId,
    reference: cited,
    offset: 3
  });
  expect(JSON.stringify(last.metadata)).toContain('last');
  expect(last.referenceCoverage?.nextOffset).toBeUndefined();
  const whole = await call('readreference', {
    documentId: saved.documentId,
    reference: reference(saved)
  });
  expect(whole.referenceCoverage).toMatchObject({
    window: { sheetId, rowStart: 1, columnStart: 1 },
    complete: false
  });
  expect(JSON.stringify(whole.metadata)).toContain('outside');
});

it('includes only the cited Word table cells and rejects a missing PPT object', () => {
  const base = { documentId: 'doc', version: 1, digest: 'a'.repeat(64) };
  expect(
    scopedOfficeMetadata(
      {
        blocks: [
          { blockId: 'p1', type: 'paragraph', text: 'private' },
          { blockId: 'p2', type: 'cell', table: 't1', text: 'inside' },
          { blockId: 'p3', type: 'cell', table: 't2', text: 'private' },
          { blockId: 't1', type: 'table' }
        ]
      },
      [{ ...base, format: 'docx', blockId: 't1' }]
    )['blocks']
  ).toEqual([
    { blockId: 'p2', type: 'cell', table: 't1', text: 'inside' },
    { blockId: 't1', type: 'table' }
  ]);
  expect(() =>
    scopedOfficeMetadata(
      { slides: [{ slideId: 's1', elements: [{ elementId: 'e1', text: 'private' }] }] },
      [{ ...base, format: 'pptx', slideId: 's1', elementId: 'missing' }]
    )
  ).toThrow('selected object was not returned');
});
