import { describe, expect, test } from 'vitest';
import { FORMATS } from '../../packages/office/src/formats.js';
import { PdfFormatEngine } from '../../packages/office/src/pdf-format.js';
import { ComputeHost } from '../../packages/office/src/worker-host.js';
import { documentDigest, InMemoryDocumentStore } from '../../packages/document/src/index.js';
import { OfficeService } from '../../packages/office/src/service.js';
import {
  resolvePdfReviewTarget,
  type ReviewScope
} from '../../packages/office/src/review-scope.js';

function pdfFixture(pageCount = 1, lastPageExtra = ''): Uint8Array {
  const fontId = pageCount * 2 + 3;
  const pages = Array.from({ length: pageCount }, (_, index) => 3 + index * 2);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>`
  ];
  for (let index = 0; index < pageCount; index += 1) {
    const text = `BT /F1 12 Tf 20 50 Td (${index === 0 ? 'Hello PDF' : 'Secret page'}) Tj ET${lastPageExtra && index === pageCount - 1 ? `\nBT /F1 12 Tf 130 50 Td (${lastPageExtra}) Tj ET` : ''}`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents ${pages[index]! + 1} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`,
      `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`
    );
  }
  objects.push(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Title (PDF fixture) >>'
  );
  let source = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, body] of objects.entries()) {
    offsets.push(Buffer.byteLength(source));
    source += `${index + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = Buffer.byteLength(source);
  source += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) source += `${String(offset).padStart(10, '0')} 00000 n \n`;
  source += `trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(source, 'ascii');
}

describe('PDF format groundwork', () => {
  test('inspects pages and text without rewriting original bytes', async () => {
    const source = pdfFixture();
    const engine = new PdfFormatEngine();
    const inspected = await engine.inspect(source);
    expect(inspected.document).toBe(source);
    expect(inspected.metadata).toMatchObject({
      kind: 'pdf',
      title: 'PDF fixture',
      pageCount: 1,
      editable: false,
      textExtraction: 'pdfjs',
      textTruncated: false,
      pages: [
        {
          page: 1,
          widthPt: 200,
          heightPt: 100,
          displayWidthPt: 200,
          displayHeightPt: 100,
          annotations: []
        }
      ]
    });
    expect(inspected.metadata['text']).toContain('Hello PDF');
    expect((await engine.export(source)).document).toBe(source);
    expect((await engine.render(source)).pdfBytes).toBe(source);
  });

  test('rejects malformed input and does not advertise incomplete PDF editing', async () => {
    const engine = new PdfFormatEngine();
    await expect(engine.inspect(Buffer.from('%PDF-invalid'))).rejects.toMatchObject({
      code: 'packageInvalid'
    });
    expect(() => engine.apply()).toThrow(/not available/);
    expect(FORMATS.pdf).toMatchObject({
      available: true,
      editable: false,
      creatable: false,
      composable: false
    });
    expect(engine.capabilities()).toMatchObject({ editable: false, commands: [] });
  });

  test('opens and renders original PDF bytes while refusing creation and edits', async () => {
    const source = pdfFixture(2);
    const host = new ComputeHost({ maxWorkers: 1 });
    const service = new OfficeService({
      store: new InMemoryDocumentStore(),
      compute: (job, signal) => host.run(job, signal),
      attachments: {
        read: async () => ({ name: 'source.pdf', content: source }),
        publish: async (_actor, id, name) => ({ id, name })
      },
      installationAuthorizer: { authorize: async () => true }
    });
    const actor = { tenantId: 'tenant', userId: 'alice' };
    try {
      const opened = (await service.invoke(
        actor,
        'open',
        JSON.stringify({ attachmentId: 'source' }),
        'open-pdf'
      )) as { documentId: string; version: number; digest: string; metadata: unknown };
      expect(opened.metadata).toMatchObject({
        pageCount: 2,
        editable: false,
        text: expect.stringContaining('Hello PDF')
      });
      const rendered = (await service.invoke(
        actor,
        'render',
        JSON.stringify({ documentId: opened.documentId }),
        ''
      )) as { metadata: { pdfBytes: Uint8Array } };
      expect(Buffer.from(rendered.metadata.pdfBytes)).toEqual(Buffer.from(source));
      await expect(
        service.invoke(
          actor,
          'create',
          JSON.stringify({ title: 'new', format: 'pdf' }),
          'create-pdf'
        )
      ).rejects.toBeTruthy();
      await expect(
        service.invoke(
          actor,
          'transact',
          JSON.stringify({
            documentId: opened.documentId,
            baseVersion: opened.version,
            baseDigest: opened.digest,
            commands: JSON.stringify([
              { type: 'addPdfNote', page: 1, xPt: 10, yPt: 10, text: 'no edits' }
            ])
          }),
          'edit-pdf'
        )
      ).rejects.toBeTruthy();
    } finally {
      await service.close();
      await host.dispose();
    }
  });

  test('runs the asynchronous PDF reader inside the bounded compute host', async () => {
    const host = new ComputeHost({ maxWorkers: 1 });
    try {
      const source = pdfFixture();
      const inspected = await host.run<{
        document: Uint8Array;
        metadata: { kind: string; pageCount: number; text: string };
      }>({ operation: 'inspect', format: 'pdf', content: source });
      expect(inspected.metadata).toMatchObject({
        kind: 'pdf',
        pageCount: 1,
        text: 'Hello PDF'
      });
      expect(Buffer.from(inspected.document)).toEqual(source);
      const rendered = await host.run<{ metadata: { pdfBytes: Uint8Array } }>({
        operation: 'render',
        format: 'pdf',
        content: source
      });
      expect(Buffer.from(rendered.metadata.pdfBytes)).toEqual(source);
    } finally {
      await host.dispose();
    }
  });

  test('a selected page never includes document-wide text or other pages', async () => {
    const source = pdfFixture(2);
    const engine = new PdfFormatEngine();
    const selected = await engine.inspect(source, { page: 2 });
    expect(selected.metadata).toMatchObject({
      partial: true,
      target: { page: 2 },
      pageCount: 2,
      pages: [{ page: 2, text: 'Secret page' }]
    });
    expect(selected.metadata).not.toHaveProperty('text');
    expect(JSON.stringify(selected.metadata)).not.toContain('Hello PDF');
    const region = await engine.inspect(source, {
      page: 2,
      region: {
        coordinateSpace: 'displayedCropPageTopLeftPt',
        xMinPt: 0,
        yMinPt: 0,
        xMaxPt: 100,
        yMaxPt: 50
      }
    });
    expect(region.metadata).toMatchObject({
      textExtraction: 'unavailable',
      pages: [{ page: 2, text: '', textPositionStatus: 'unavailable', annotations: [] }]
    });
    expect(JSON.stringify(region.metadata)).not.toContain('Secret page');
    await expect(engine.inspect(source, { page: 3 })).rejects.toMatchObject({
      code: 'targetMissing'
    });
    await expect(
      engine.inspect(source, { page: 1, annotationId: 'missing' })
    ).rejects.toMatchObject({ code: 'targetMissing' });
  });

  test('a sealed PDF region returns only wholly contained positioned text', async () => {
    const source = pdfFixture(2, 'Other');
    const engine = new PdfFormatEngine();
    const inside = await engine.inspect(source, {
      page: 2,
      region: {
        coordinateSpace: 'displayedCropPageTopLeftPt',
        xMinPt: 10,
        yMinPt: 30,
        xMaxPt: 110,
        yMaxPt: 70
      }
    });
    expect(inside.metadata).toMatchObject({
      partial: true,
      textExtraction: 'pdfjsRegion',
      pages: [{ page: 2, text: 'Secret page', textPositionStatus: 'partial' }]
    });
    expect(JSON.stringify(inside.metadata)).not.toContain('Hello PDF');
    expect(JSON.stringify(inside.metadata)).not.toContain('Other');
    const outside = await engine.inspect(source, {
      page: 2,
      region: {
        coordinateSpace: 'displayedCropPageTopLeftPt',
        xMinPt: 110,
        yMinPt: 30,
        xMaxPt: 190,
        yMaxPt: 70
      }
    });
    expect(outside.metadata).toMatchObject({ pages: [{ page: 2, text: 'Other' }] });
    expect(JSON.stringify(outside.metadata)).not.toContain('Secret page');
    const clipped = await engine.inspect(source, {
      page: 2,
      region: {
        coordinateSpace: 'displayedCropPageTopLeftPt',
        xMinPt: 10,
        yMinPt: 30,
        xMaxPt: 45,
        yMaxPt: 70
      }
    });
    expect(clipped.metadata).toMatchObject({
      pages: [{ page: 2, text: '', textPositionStatus: 'partial' }]
    });
    expect(JSON.stringify(clipped.metadata)).not.toContain('Secret page');
  });

  test('a PDF review scope derives a narrow target and rejects wider reads', async () => {
    const source = Buffer.from(pdfFixture(2));
    const store = new InMemoryDocumentStore();
    const documentId = 'office-pdf-review';
    const digest = documentDigest(source);
    const actor = { tenantId: 'tenant', userId: 'alice' };
    await store.insertRevision(actor, {
      id: documentId,
      version: 1,
      content: source,
      digest,
      format: 'pdf',
      sourceName: 'review.pdf'
    });
    const scope: ReviewScope = {
      documentId,
      version: 1,
      digest,
      format: 'pdf',
      page: 2
    };
    expect(resolvePdfReviewTarget([scope], documentId, undefined)).toEqual({ page: 2 });
    expect(resolvePdfReviewTarget([scope], documentId, { page: 1 })).toBeUndefined();
    expect(
      resolvePdfReviewTarget([scope], documentId, { page: 2, unexpected: true })
    ).toBeUndefined();
    const host = new ComputeHost({ maxWorkers: 1 });
    const service = new OfficeService({
      store,
      compute: (job, signal) => host.run(job, signal),
      attachments: {
        async read() {
          throw new Error('not needed');
        },
        async publish() {
          throw new Error('not needed');
        }
      },
      installationAuthorizer: { authorize: async () => true }
    });
    const context = {
      actor,
      installationId: 'install-1',
      callId: 'call-1',
      turnId: 'turn-1',
      source: 'model' as const,
      reviews: [scope]
    };
    try {
      const selected = (await service.invokeWithContext(
        context,
        'inspect',
        JSON.stringify({ documentId }),
        ''
      )) as { metadata: Record<string, unknown> };
      expect(selected.metadata).toMatchObject({
        partial: true,
        target: { page: 2 },
        pages: [{ page: 2, text: 'Secret page' }]
      });
      expect(JSON.stringify(selected.metadata)).not.toContain('Hello PDF');
      await expect(
        service.invokeWithContext(
          context,
          'inspect',
          JSON.stringify({ documentId, target: { page: 1 } }),
          ''
        )
      ).rejects.toMatchObject({ code: 'review_scope_denied' });
      const region = {
        coordinateSpace: 'displayedCropPageTopLeftPt',
        xMinPt: 0,
        yMinPt: 0,
        xMaxPt: 100,
        yMaxPt: 50
      };
      const regionContext = { ...context, reviews: [{ ...scope, region }] };
      const selectedRegion = (await service.invokeWithContext(
        regionContext,
        'inspect',
        JSON.stringify({ documentId }),
        ''
      )) as { metadata: Record<string, unknown> };
      expect(selectedRegion.metadata).toMatchObject({
        partial: true,
        target: { page: 2, region },
        pages: [{ page: 2, text: '', textPositionStatus: 'unavailable' }]
      });
      expect(JSON.stringify(selectedRegion.metadata)).not.toContain('Secret page');
      const containedRegion = {
        coordinateSpace: 'displayedCropPageTopLeftPt' as const,
        xMinPt: 10,
        yMinPt: 30,
        xMaxPt: 110,
        yMaxPt: 70
      };
      const containedContext = { ...context, reviews: [{ ...scope, region: containedRegion }] };
      const contained = (await service.invokeWithContext(
        containedContext,
        'inspect',
        JSON.stringify({ documentId }),
        ''
      )) as { metadata: Record<string, unknown> };
      expect(contained.metadata).toMatchObject({
        partial: true,
        target: { page: 2, region: containedRegion },
        pages: [{ page: 2, text: 'Secret page' }]
      });
      expect(JSON.stringify(contained.metadata)).not.toContain('Hello PDF');
      await expect(
        service.invokeWithContext(
          regionContext,
          'inspect',
          JSON.stringify({ documentId, target: { page: 2 } }),
          ''
        )
      ).rejects.toMatchObject({ code: 'review_scope_denied' });
    } finally {
      await service.close();
      await host.dispose();
    }
  });
});

test('renders bounded PDF page images in the worker with explicit remaining coverage', async () => {
  const host = new ComputeHost({ maxWorkers: 1 });
  try {
    const result = await host.run<{
      metadata: {
        pageCount: number;
        pages: { page: number; width: number; height: number; png: string }[];
        nextPage: number | null;
        coverage: string;
      };
    }>({
      operation: 'render-pages',
      format: 'pdf',
      content: pdfFixture(3),
      target: JSON.stringify({ fromPage: 2, count: 1 })
    });
    expect(result.metadata).toMatchObject({ pageCount: 3, nextPage: 3, coverage: 'partial' });
    expect(result.metadata.pages).toHaveLength(1);
    const page = result.metadata.pages[0]!;
    expect(page).toMatchObject({ page: 2, width: 400, height: 200 });
    expect(Buffer.from(page.png, 'base64').subarray(0, 8)).toEqual(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    );
    await expect(
      host.run({
        operation: 'render-pages',
        format: 'pdf',
        content: pdfFixture(),
        target: JSON.stringify({ count: 5 })
      })
    ).rejects.toThrow();
  } finally {
    await host.dispose();
  }
});
