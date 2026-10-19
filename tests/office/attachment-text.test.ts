/** Prepared for the unified verification phase. */
import { Context } from '@keeco/cordis';
import { describe, expect, it } from 'vitest';
import { DocumentError, InMemoryDocumentStore } from '@keeco/document';
import { attachmentTextFromInspection, type AttachmentsPort } from '@keeco/office';
import { createOfficePlugin } from '@keeco/plugins/builtin/office';
import { DocxFormatEngine } from '../../packages/plugins/src/builtin/office/service/src/docx-format.js';

describe('attachment extraction using the existing Office host', () => {
  it('preserves attachment text beyond the former 200,000 character limit', () => {
    const text = '资料'.repeat(110_000) + '完整结尾';
    expect(attachmentTextFromInspection('pdf', { text })).toEqual({ text, truncated: false });
  });
  it('parses a real DOCX, memoizes digest-bound extraction without new hash-ID artifacts and keeps it owner-scoped', async () => {
    const created = new DocxFormatEngine().create('项目资料', '');
    const files = new Map<string, { name: string; content: Uint8Array }>([
      ['tenant:alice:source', { name: '资料.docx', content: created.document }]
    ]);
    let published = 0;
    const attachments: AttachmentsPort = {
      async read(actor, id) {
        const file = files.get(`${actor.tenantId}:${actor.userId}:${id}`);
        if (!file) throw new DocumentError('document_not_found', 'Attachment not found');
        return file;
      },
      async publish(actor, id, name, content) {
        files.set(`${actor.tenantId}:${actor.userId}:${id}`, { name, content });
        published += 1;
        return { id, name };
      }
    };
    const root = new Context();
    const fiber = root.plugin(
      createOfficePlugin({
        store: new InMemoryDocumentStore(),
        attachments,
        installationAuthorizer: { authorize: async () => true }
      })
    );
    await fiber;
    try {
      const actor = { tenantId: 'tenant', userId: 'alice' };
      const first = await root.office.extractAttachmentText(actor, 'source');
      expect(first.text).toContain('项目资料');
      expect(first.contentDigest).toMatch(/^sha256:/);
      expect(await root.office.extractAttachmentText(actor, 'source')).toEqual(first);
      expect(published).toBe(0);
      await expect(
        root.office.extractAttachmentText({ ...actor, userId: 'bob' }, 'source')
      ).rejects.toMatchObject({ code: 'document_not_found' });
    } finally {
      await fiber.dispose();
    }
  });

  it('preserves the partial scope of a spreadsheet inspection and rejects empty scanned pages', () => {
    expect(
      attachmentTextFromInspection('xlsx', {
        sheets: [
          {
            name: '预算',
            truncated: true,
            cells: [{ cell: 'A1', value: 42, formula: 'SUM(B1:B3)', calculation: 'deferred' }]
          }
        ]
      })
    ).toMatchObject({ truncated: true, text: expect.stringContaining('A1: 42') });
    expect(() =>
      attachmentTextFromInspection('pdf', { text: '', textExtraction: 'pdfjs' })
    ).toThrow('OCR');
  });
});
