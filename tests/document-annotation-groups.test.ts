import { describe, expect, it } from 'vitest';
import { InMemoryDocumentStore, documentDigest } from '@keeco/document';
import {
  sessionDocumentAnnotationSchema,
  documentCollaborationStateSchema
} from '@keeco/contracts';
import { verifySessionDocumentReferences } from '../packages/execution-plane/src/session-document-context.js';

const actor = { tenantId: 'test', userId: 'test' };
const content = Buffer.from('isolated annotation authority test');
const digest = documentDigest(content);
const ranges = [0, 1, 2].map((index) => ({
  documentId: 'document',
  version: 1,
  digest,
  format: 'docx' as const,
  name: '报告.docx',
  label: `段落${index}`,
  blockId: `p${index}`,
  startCharacter: index ? 0 : 2,
  endCharacter: 5
}));
const note = {
  id: 'legacy-note',
  selection: ranges[0]!,
  selections: ranges,
  text: '统一精简',
  status: 'open' as const,
  createdAt: '2026-10-16T00:00:00.000Z',
  updatedAt: '2026-10-16T00:00:00.000Z'
};

describe('group annotation scope', () => {
  it('admits a non-primary member without broadening the explicit reference', async () => {
    const store = new InMemoryDocumentStore();
    await store.commitBatch(actor, 'document', {
      expectedVersion: 0,
      revision: {
        id: 'document',
        version: 1,
        digest,
        content,
        format: 'docx',
        sourceName: '报告.docx'
      },
      proposals: [],
      receipt: { key: 'create', digest, response: {} }
    });
    const verified = await verifySessionDocumentReferences(store, actor, [
      { selection: ranges[1]!, annotations: [note] }
    ]);
    expect(verified).toHaveLength(1);
    expect(verified[0]!.selection).toEqual(ranges[1]);
    await expect(
      verifySessionDocumentReferences(store, actor, [
        { selection: { ...ranges[1]!, endCharacter: 6 }, annotations: [note] }
      ])
    ).rejects.toThrow('document_annotation_selection_mismatch');
    await expect(
      verifySessionDocumentReferences(store, actor, [
        {
          selection: ranges[1]!,
          annotations: [{ ...note, selections: [ranges[0]!, { ...ranges[1]!, version: 2 }] }]
        }
      ])
    ).rejects.toThrow('invalid');
  });
  it('rejects duplicate, mixed-document and empty group ranges and forged remaining scopes', () => {
    expect(sessionDocumentAnnotationSchema.safeParse(note).success).toBe(true);
    for (const selections of [
      [ranges[0], ranges[0]],
      [ranges[0], { ...ranges[1], documentId: 'other' }],
      [ranges[0], { ...ranges[1], startCharacter: 5 }]
    ]) {
      expect(sessionDocumentAnnotationSchema.safeParse({ ...note, selections }).success).toBe(
        false
      );
    }
    expect(
      documentCollaborationStateSchema.safeParse({
        annotations: [note],
        submitted: [
          {
            id: note.id,
            selection: note.selection,
            selections: ranges,
            updatedAt: note.updatedAt,
            remainingSelections: [{ ...ranges[1], blockId: 'outside' }]
          }
        ]
      }).success
    ).toBe(false);
  });
});
