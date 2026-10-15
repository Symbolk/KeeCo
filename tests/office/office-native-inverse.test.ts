import { afterEach, expect, it } from 'vitest';
import { InMemoryDocumentStore, documentDigest } from '@keeco/document';
import { ComputeHost, OfficeService } from '@keeco/office';
import { zipFromParts, parseZip } from '@keeco/office-kernel';
import { reverseOoxml } from '../../packages/office/src/ooxml-inverse.js';
import { OoxmlPackage } from '../../packages/office/src/ooxml-package.js';

const actor = { tenantId: 'native-inverse-tenant', userId: 'native-inverse-owner' };
const hosts: ComputeHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
});
interface View {
  documentId: string;
  version: number;
  digest: string;
  operationId: string;
  metadata: {
    blocks?: Array<{ blockId: string; text: string }>;
    sheets?: Array<{
      sheetId: string;
      cells: Array<{ cell: string; value: string; formula?: string }>;
    }>;
    slides?: Array<{
      slideId: string;
      notes: string;
      elements: Array<{ elementId: string; text: string; paragraphs?: Array<{ text: string }> }>;
    }>;
  };
}
async function fixture(format: 'docx' | 'xlsx' | 'pptx') {
  const store = new InMemoryDocumentStore(),
    host = new ComputeHost();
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
  const call = (operation: string, args: Record<string, unknown>) =>
    service.invoke(
      actor,
      operation,
      JSON.stringify(args),
      `native-inverse-${key++}`
    ) as Promise<View>;
  const created = await call('create', { format, title: 'Native 原稿 😀' });
  const save = (base: View, commands: unknown[]) =>
    call('transact', {
      documentId: base.documentId,
      baseVersion: base.version,
      baseDigest: base.digest,
      commands
    });
  const undo = (base: View, operationId: string) =>
    call('undo', {
      documentId: base.documentId,
      baseVersion: base.version,
      baseDigest: base.digest,
      operationId
    });
  return { store, service, call, created, save, undo };
}
it('reverses a Word text and style group while retaining a later independent paragraph and unknown package parts', async () => {
  const { store, created, save, undo } = await fixture('docx');
  const base = await save(created, [
    { type: 'insertParagraph', afterBlockId: 'p1', text: '第二段 原文' }
  ]);
  const imported = await store.readRevision(actor, base.documentId, base.version);
  const unknown = Buffer.from('opaque-unsupported-native-data');
  const withUnknown = new OoxmlPackage(imported.content).replaceParts({
    'custom/opaque.bin': unknown
  });
  await store.transact(actor, base.documentId, 'add-unknown-part', '0'.repeat(64), async (tx) => {
    await tx.commit({
      ...tx.current(),
      version: base.version + 1,
      content: Buffer.from(withUnknown),
      digest: documentDigest(Buffer.from(withUnknown))
    });
    return {};
  });
  const current = await store.readRevision(actor, base.documentId, 0);
  const baseline = { ...base, version: current.version, digest: current.digest };
  const grouped = await save(baseline, [
    { type: 'setTextBody', blockId: 'p1', text: 'AI 原生修改 😀' },
    { type: 'setParagraphStyle', blockId: 'p1', bold: true, textColor: '#123456' }
  ]);
  const later = await save(grouped, [
    { type: 'setTextBody', blockId: 'p2', text: '第二段 后续人工修改' }
  ]);
  const reverted = await undo(later, grouped.operationId);
  expect(reverted.metadata.blocks?.map((b) => b.text)).toEqual([
    'Native 原稿 😀',
    '第二段 后续人工修改'
  ]);
  const restoredBytes = (await store.readRevision(actor, created.documentId, 0)).content;
  const originalBytes = (await store.readRevision(actor, created.documentId, baseline.version))
    .content;
  expect(new OoxmlPackage(restoredBytes).part('custom/opaque.bin')).toEqual(unknown);
  expect(
    Buffer.from(
      parseZip(restoredBytes).entries.find((e) => e.name === 'custom/opaque.bin')!.localRecord
    )
  ).toEqual(
    Buffer.from(
      parseZip(withUnknown).entries.find((e) => e.name === 'custom/opaque.bin')!.localRecord
    )
  );
  const p1 = (bytes: Uint8Array) =>
    Buffer.from(new OoxmlPackage(bytes).part('word/document.xml'))
      .toString()
      .match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/)?.[0];
  expect(p1(restoredBytes)).toBe(p1(originalBytes));
  expect(
    (await store.readOperation(actor, created.documentId, reverted.operationId)).preservesAnchors
  ).toBe(true);
  const redone = await undo(reverted, reverted.operationId);
  expect(redone.digest).toBe(later.digest);
});
it('retains independent Excel input changes and recomputes dependent formula caches after inversion', async () => {
  const { created, save, undo } = await fixture('xlsx');
  const base = await save(created, [
    { type: 'setTableCell', sheetId: 's1', cell: 'A1', number: 1 },
    { type: 'setTableCell', sheetId: 's1', cell: 'B1', number: 2 },
    { type: 'setCellFormula', sheetId: 's1', cell: 'C1', formula: 'A1+B1' }
  ]);
  const grouped = await save(base, [
    { type: 'setTableCell', sheetId: 's1', cell: 'A1', number: 10 }
  ]);
  const later = await save(grouped, [
    { type: 'setTableCell', sheetId: 's1', cell: 'B1', number: 20 }
  ]);
  const reverted = await undo(later, grouped.operationId);
  const cells = reverted.metadata.sheets?.[0]?.cells;
  expect(cells?.find((c) => c.cell === 'A1')?.value).toBe('1');
  expect(cells?.find((c) => c.cell === 'B1')?.value).toBe('20');
  expect(cells?.find((c) => c.cell === 'C1')?.value).toBe('21');
  expect(cells?.find((c) => c.cell === 'C1')?.formula).toBe('A1+B1');
  expect((await undo(reverted, reverted.operationId)).digest).toBe(later.digest);
});
it('reverses native PPT notes without discarding a later edit to a page object', async () => {
  const { created, save, undo } = await fixture('pptx');
  const slide = created.metadata.slides![0]!,
    element = slide.elements.find((e) => e.text)!;
  const grouped = await save(created, [
    { type: 'setNotes', slideId: slide.slideId, text: 'Native notes change' }
  ]);
  const later = await save(grouped, [
    {
      type: 'setTextBody',
      elementId: element.elementId,
      paragraphs: [{ runs: [{ text: '后续正文 😀' }] }]
    }
  ]);
  const reverted = await undo(later, grouped.operationId);
  expect(JSON.stringify(reverted.metadata)).toContain('后续正文 😀');
  expect(JSON.stringify(reverted.metadata)).not.toContain('Native notes change');
  expect((await undo(reverted, reverted.operationId)).digest).toBe(later.digest);
});
for (const format of ['docx', 'xlsx', 'pptx'] as const)
  it(`rejects overlapping ${format} changes without committing an inverse or a revision`, async () => {
    const { store, created, save, undo } = await fixture(format);
    const command = (text: string) =>
      format === 'docx'
        ? { type: 'setTextBody', blockId: 'p1', text }
        : format === 'xlsx'
          ? { type: 'setTableCell', sheetId: 's1', cell: 'A1', value: text }
          : { type: 'setNotes', slideId: created.metadata.slides![0]!.slideId, text };
    const grouped = await save(created, [command('first')]),
      later = await save(grouped, [command('later')]);
    await expect(undo(later, grouped.operationId)).rejects.toMatchObject({
      code: 'version_conflict'
    });
    expect((await store.readRevision(actor, created.documentId, 0)).digest).toBe(later.digest);
    expect((await store.listOperations(actor, created.documentId)).length).toBe(3);
  });
it('rejects a later structural Word edit rather than guessing a positional paragraph anchor', async () => {
  const { store, created, save, undo } = await fixture('docx');
  const grouped = await save(created, [{ type: 'setTextBody', blockId: 'p1', text: 'target' }]);
  const later = await save(grouped, [{ type: 'insertParagraph', text: 'new preceding paragraph' }]);
  await expect(undo(later, grouped.operationId)).rejects.toMatchObject({
    code: 'version_conflict'
  });
  expect((await store.readRevision(actor, created.documentId, 0)).version).toBe(later.version);
});
it('merges attributes independently and rejects duplicated keyed targets in OOXML', () => {
  const pack = (xml: string) =>
    zipFromParts({ 'test.xml': Buffer.from(xml), 'unknown.bin': Buffer.from('preserved') });
  const before = pack('<root><cell id="1" a="old" b="base"/><cell id="2"/></root>');
  const after = pack('<root><cell id="1" a="new" b="base"/><cell id="2"/></root>');
  const current = pack('<root><cell id="1" a="new" b="later"/><cell id="2"/></root>');
  const result = new OoxmlPackage(reverseOoxml(before, after, current));
  expect(Buffer.from(result.part('test.xml')).toString()).toContain('a="old" b="later"');
  expect(result.part('unknown.bin')).toEqual(Buffer.from('preserved'));
  expect(() =>
    reverseOoxml(
      before,
      after,
      pack('<root><cell id="1" a="new" b="later"/><cell id="1" a="new"/></root>')
    )
  ).toThrow();
});

it('redoes a persisted Word inverse while retaining a subsequent independent edit', async () => {
  const { created, save, undo } = await fixture('docx');
  const base = await save(created, [
    { type: 'insertParagraph', afterBlockId: 'p1', text: 'later range' }
  ]);
  const grouped = await save(base, [
    { type: 'setTextBody', blockId: 'p1', text: 'grouped text' },
    { type: 'setParagraphStyle', blockId: 'p1', italic: true }
  ]);
  const later = await save(grouped, [
    { type: 'setTextBody', blockId: 'p2', text: 'first later edit' }
  ]);
  const reverted = await undo(later, grouped.operationId);
  const newest = await save(reverted, [
    { type: 'setTextBody', blockId: 'p2', text: 'second later edit' }
  ]);
  const redone = await undo(newest, reverted.operationId);
  expect(redone.metadata.blocks?.map((b) => b.text)).toEqual(['grouped text', 'second later edit']);
});

it('rejects an entire multi-target Word group when only one target conflicts', async () => {
  const { store, created, save, undo } = await fixture('docx');
  const base = await save(created, [
    { type: 'insertParagraph', afterBlockId: 'p1', text: 'second original' }
  ]);
  const grouped = await save(base, [
    { type: 'setTextBody', blockId: 'p1', text: 'first grouped' },
    { type: 'setTextBody', blockId: 'p2', text: 'second grouped' }
  ]);
  const later = await save(grouped, [{ type: 'setTextBody', blockId: 'p2', text: 'second newer' }]);
  await expect(undo(later, grouped.operationId)).rejects.toMatchObject({
    code: 'version_conflict'
  });
  expect((await store.readRevision(actor, created.documentId, 0)).digest).toBe(later.digest);
  expect((await store.listOperations(actor, created.documentId)).length).toBe(4);
});

it('records proved commands and model provenance when a human accepts a sealed native proposal', async () => {
  const { store, service, call, created, save, undo } = await fixture('docx');
  const base = await save(created, [
    { type: 'insertParagraph', afterBlockId: 'p1', text: 'independent paragraph' }
  ]);
  const commands = [
    { type: 'setTextBody', blockId: 'p1', text: 'model proposal text' },
    { type: 'setParagraphStyle', blockId: 'p1', italic: true }
  ];
  const proposal = (await service.invokeWithContext(
    {
      actor,
      source: 'model',
      installationId: 'native-model-installation',
      callId: 'native-model-proposal',
      turnId: 'native-model-turn',
      reviews: [
        {
          documentId: base.documentId,
          version: base.version,
          digest: base.digest,
          format: 'docx',
          blockId: 'p1',
          intent: 'preview'
        }
      ]
    },
    'propose',
    JSON.stringify({
      documentId: base.documentId,
      baseVersion: base.version,
      baseDigest: base.digest,
      commands
    }),
    'native-model-proposal'
  )) as { proposalId: string; proposalDigest: string };
  const accepted = await call('confirm', {
    documentId: base.documentId,
    proposalId: proposal.proposalId,
    proposalDigest: proposal.proposalDigest,
    baseVersion: base.version,
    baseDigest: base.digest
  });
  expect(await store.readOperation(actor, base.documentId, accepted.operationId)).toMatchObject({
    kind: 'confirm',
    source: 'human',
    proposalSource: 'model',
    proposalId: proposal.proposalId,
    commands
  });
  const later = await save(accepted, [
    { type: 'setTextBody', blockId: 'p2', text: 'later human content' }
  ]);
  const reverted = await undo(later, accepted.operationId);
  expect(reverted.metadata.blocks?.map((b) => b.text)).toEqual([
    'Native 原稿 😀',
    'later human content'
  ]);
});

it('does not allocate a revision or inverse for a host commit with identical content', async () => {
  const { store, created, call, undo } = await fixture('docx');
  await store.transact(
    actor,
    created.documentId,
    'host-no-content-change',
    '0'.repeat(64),
    async (tx) => {
      await tx.commit({ ...tx.current(), version: created.version + 1 });
      return {};
    }
  );
  const current = await call('inspect', { documentId: created.documentId });
  expect(await undo(current, current.operationId)).toMatchObject({
    version: 2,
    digest: created.digest,
    noChange: true,
    reversalApplied: false
  });
  expect((await store.listOperations(actor, created.documentId)).length).toBe(2);
  expect((await store.readRevision(actor, created.documentId, 0)).version).toBe(2);
});

it('preserves untouched attribute syntax and restores added or removed attributes independently', () => {
  const pack = (xml: string) => zipFromParts({ 'test.xml': Buffer.from(xml) });
  const syntax = "untouched='quoted &quot; and &#9;'";
  const inverse = reverseOoxml(
    pack(`<root a="old" ${syntax}/>`),
    pack(`<root a="new" ${syntax}/>`),
    pack(`<root a="new" ${syntax} later='yes'/>`)
  );
  const xml = Buffer.from(new OoxmlPackage(inverse).part('test.xml')).toString();
  expect(xml).toContain(syntax);
  expect(xml).toContain("later='yes'");
  expect(xml).toContain('a="old"');
  const removed = reverseOoxml(
    pack('<root/>'),
    pack('<root a="added"/>'),
    pack('<root a="added" b=\'later\'/>')
  );
  expect(Buffer.from(new OoxmlPackage(removed).part('test.xml')).toString()).toBe(
    "<root b='later'/>"
  );
  const restored = reverseOoxml(
    pack('<root a="old"/>'),
    pack('<root/>'),
    pack("<root b='later'/>")
  );
  expect(Buffer.from(new OoxmlPackage(restored).part('test.xml')).toString()).toBe(
    '<root b=\'later\' a="old"/>'
  );
});

it('reverses all changed parts even when an unknown part name is a JavaScript prototype key', () => {
  const pack = (a: string, part: string, b = 'base') =>
    zipFromParts(
      Object.fromEntries([
        ['test.xml', Buffer.from(`<root a="${a}" b="${b}"/>`)],
        ['__proto__', Buffer.from(part)]
      ])
    );
  const reversed = new OoxmlPackage(
    reverseOoxml(pack('old', 'old-part'), pack('new', 'new-part'), pack('new', 'new-part', 'later'))
  );
  expect(Buffer.from(reversed.part('__proto__')).toString()).toBe('old-part');
  expect(Buffer.from(reversed.part('test.xml')).toString()).toContain('a="old" b="later"');
});

it('does not remove shared style definitions that later content may reference', () => {
  const pack = (styles: string, document: string) =>
    zipFromParts({
      'word/styles.xml': Buffer.from(styles),
      'word/document.xml': Buffer.from(document)
    });
  const oldStyles = '<styles><style id="base"/></styles>',
    newStyles = '<styles><style id="base"/><style id="new"/></styles>';
  const before = pack(oldStyles, '<document><p style="base"/><p/></document>');
  const after = pack(newStyles, '<document><p style="new"/><p/></document>');
  const current = pack(newStyles, '<document><p style="new"/><p style="new"/></document>');
  expect(() => reverseOoxml(before, after, current)).toThrow(/reference-aware reversal/);
  const withoutStyles = zipFromParts({
    'word/document.xml': new OoxmlPackage(before).part('word/document.xml')
  });
  expect(() => reverseOoxml(withoutStyles, after, current)).toThrow(/reference-aware reversal/);
});
