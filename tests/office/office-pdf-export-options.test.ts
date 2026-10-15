import { describe, expect, test, afterAll } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createNodeHost } from '@keeco/office-kernel/node-host';
import { InMemoryDocumentStore } from '../../packages/document/src/memory.js';
import { type DocumentActor } from '../../packages/document/src/types.js';
import { OfficeService, ComputeHost, type AttachmentsPort } from '@keeco/office';
import { DocxFormatEngine } from '../../packages/office/src/docx-format.js';
import { XlsxFormatEngine } from '../../packages/office/src/xlsx-format.js';
import { pptxEngine } from '../../packages/office/src/formats.js';
import { mmToPt } from '../../packages/office/src/pdf-options.js';

/**
 * D-05 选范围和页面设置：PDF export options are honest per format — a page
 * range selects laid-out Word pages / visible slides with decorations keeping
 * their ORIGINAL index, spreadsheets select sheets by id, orientation and
 * margins override the declared/default geometry, options change the
 * content-addressed publication id, and a kernel verdict naming a user
 * mistake (range beyond the document, unknown sheet) stays a request error
 * instead of masquerading as compute_unavailable.
 */

const host = createNodeHost();
const docxEngine = new DocxFormatEngine();
const xlsxEngine = new XlsxFormatEngine();

type PdfHandle = { pdf: PDFDocumentProxy; close: () => Promise<void> };

async function openPdf(bytes: Uint8Array): Promise<PdfHandle> {
  const loading = getDocument({ data: Uint8Array.from(bytes), verbosity: 0 });
  try {
    const pdf = await loading.promise;
    return { pdf, close: () => loading.destroy() };
  } catch (error) {
    await loading.destroy();
    throw error;
  }
}

async function pageText(pdf: PDFDocumentProxy, pageNumber: number): Promise<string> {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  return content.items
    .map((item) => ('str' in item ? item.str : ''))
    .join('')
    .normalize('NFKC');
}

// ---------------------------------------------------------------- service --

const actor: DocumentActor = { tenantId: 'tenant', userId: 'alice' };
const liveServices: OfficeService[] = [];
const liveHosts: ComputeHost[] = [];
afterAll(async () => {
  for (const service of liveServices.splice(0)) await service.close();
  await Promise.all(liveHosts.splice(0).map((host) => host.dispose()));
});

/** Replay-safe per (owner, id), like the production attachment port. */
function publishingAttachments(): AttachmentsPort & { published: string[] } {
  const files = new Map<string, { name: string; content: Uint8Array }>();
  const published: string[] = [];
  return {
    published,
    async read(_actor, id) {
      const file = files.get(id);
      if (!file) throw new Error('office: attachment not found');
      return { name: file.name, content: file.content };
    },
    async publish(_actor, id, name, content) {
      const existing = files.get(id);
      if (existing) return { id, name: existing.name };
      files.set(id, { name, content });
      published.push(id);
      return { id, name };
    }
  };
}

function makeService(): {
  service: OfficeService;
  attachments: ReturnType<typeof publishingAttachments>;
} {
  const attachments = publishingAttachments();
  const compute = new ComputeHost();
  liveHosts.push(compute);
  const service = new OfficeService({
    store: new InMemoryDocumentStore(),
    attachments,
    compute: (job, signal) => compute.run(job, signal),
    installationAuthorizer: { authorize: async () => true }
  });
  liveServices.push(service);
  return { service, attachments };
}

async function createDocx(service: OfficeService, title: string): Promise<string> {
  const created = (await service.invoke(
    actor,
    'create',
    JSON.stringify({ format: 'docx', title, theme: 'blank' }),
    `d05-create-${title}`
  )) as { documentId: string };
  return created.documentId;
}

async function exportPdf(
  service: OfficeService,
  documentId: string,
  options?: unknown,
  key = `d05-export-${Math.random().toString(36).slice(2)}`
): Promise<Record<string, unknown>> {
  return (await service.invokeWithContext(
    { actor, installationId: 'install-1', callId: 'call-x', turnId: 'turn-x', source: 'human' },
    'export',
    JSON.stringify({ documentId, targetFormat: 'pdf', ...(options ? { options } : {}) }),
    key
  )) as Record<string, unknown>;
}

// ------------------------------------------------------------------ docx --

/** A 3-page word document with 首页不同 headers: page 1 carries 首页页眉,
 *  pages 2–3 the default 默认页眉 — everything a page range must respect. */
function threePageDocx(): Uint8Array {
  const composed = docxEngine.compose(docxEngine.create('范围导出', '', true).document, {
    kind: 'docx',
    title: '范围导出',
    replaceExisting: true,
    blocks: [
      { type: 'paragraph', text: '第一页内容。' },
      { type: 'paragraph', text: '第二页段落。' },
      { type: 'paragraph', text: '第三页段落。' }
    ]
  }).document;
  const blocks = docxEngine.inspect(composed).metadata['blocks'] as Array<Record<string, unknown>>;
  const byText = (text: string): string =>
    blocks.find((block) => block['text'] === text)!['blockId'] as string;
  return docxEngine.apply(composed, [
    { type: 'setParagraphStyle', blockId: byText('第二页段落。'), pageBreakBefore: true },
    { type: 'setParagraphStyle', blockId: byText('第三页段落。'), pageBreakBefore: true },
    {
      type: 'setPageDecorations',
      header: { text: '默认页眉', align: 'center' },
      differentFirstPage: true,
      firstHeader: { text: '首页页眉', align: 'center' }
    }
  ]).document;
}

describe('D-05 PDF export options — Word', () => {
  test('a page range selects laid-out pages and decorations keep their original index', async () => {
    const result = await docxEngine.renderPdf(threePageDocx(), {
      pageRange: { from: 2, to: 3 }
    });
    const meta = result.metadata['pdf'] as Record<string, unknown>;
    expect(meta['pageCount']).toBe(2);
    expect(meta['pdfOptions']).toEqual({ pageRange: { from: 2, to: 3, total: 3 } });
    const { pdf, close } = await openPdf(result.document);
    expect(pdf.numPages).toBe(2);
    const first = await pageText(pdf, 1);
    const second = await pageText(pdf, 2);
    // Content follows the range: pages 2 and 3, not 1 and 2.
    expect(first).toContain('第二页段落');
    expect(first).not.toContain('第一页内容');
    expect(second).toContain('第三页段落');
    // The ORIGINAL page index drives decorations: exported page 1 is document
    // page 2, so it carries the default header — never page 1's first header.
    expect(first).toContain('默认页眉');
    expect(first).not.toContain('首页页眉');
    await close();
  });

  test('orientation and margins override the declared section geometry', async () => {
    const result = await docxEngine.renderPdf(threePageDocx(), {
      orientation: 'landscape',
      margins: { top: 10, right: 12, bottom: 10, left: 12 }
    });
    const meta = result.metadata['pdf'] as Record<string, unknown>;
    expect(meta['widthPt']).toBeCloseTo(841.9, 0);
    expect(meta['heightPt']).toBeCloseTo(595.3, 0);
    expect(meta['orientation']).toBe('landscape');
    expect(meta['pdfOptions']).toEqual({
      orientation: 'landscape',
      marginsPt: { top: mmToPt(10), right: mmToPt(12), bottom: mmToPt(10), left: mmToPt(12) }
    });
    const { pdf, close } = await openPdf(result.document);
    const view = (await pdf.getPage(1)).getViewport({ scale: 1 });
    expect(view.width).toBeCloseTo(841.9, 0);
    expect(view.height).toBeCloseTo(595.3, 0);
    await close();
  });

  test('a range beyond the document is a request error, never an empty export', async () => {
    await expect(
      docxEngine.renderPdf(threePageDocx(), { pageRange: { from: 4, to: 9 } })
    ).rejects.toThrow(/exceeds the document's 3 pages/);
  });
});

// ------------------------------------------------------------------ pptx --

describe('D-05 PDF export options — PowerPoint', () => {
  function deck(): Uint8Array {
    const created = pptxEngine.create('范围演示', 'business');
    return pptxEngine.apply(
      created.document,
      [
        { type: 'insertSlide', clientRef: 'a', title: '首张' },
        { type: 'insertSlide', clientRef: 'b', title: '中张' },
        { type: 'insertSlide', clientRef: 'c', title: '末张' }
      ],
      host,
      new Map()
    ).document;
  }

  test('a slide range selects visible positions with the honest total', async () => {
    const result = await pptxEngine.renderPdf(deck(), { pageRange: { from: 2, to: 3 } });
    const meta = result.metadata['pdf'] as Record<string, unknown>;
    expect(meta['pageCount']).toBe(2);
    expect(meta['pdfOptions']).toEqual({ pageRange: { from: 2, to: 3, total: 4 } });
    const { pdf, close } = await openPdf(result.document);
    expect(pdf.numPages).toBe(2);
    await close();
  });

  test('a range beyond the visible slides is a request error', async () => {
    await expect(pptxEngine.renderPdf(deck(), { pageRange: { from: 5, to: 5 } })).rejects.toThrow(
      /exceeds the presentation's 4 visible slides/
    );
  });
});

// ------------------------------------------------------------------ xlsx --

describe('D-05 PDF export options — Excel', () => {
  function workbook(): Uint8Array {
    const created = xlsxEngine.create('选表导出', '', true);
    return xlsxEngine.apply(created.document, [
      { type: 'addSheet', name: '汇总' },
      { type: 'setTableCell', sheetId: 's1', cell: 'A1', value: '数据页甲' },
      { type: 'setTableCell', sheetId: 's2', cell: 'A1', value: '汇总页乙' }
    ]).document;
  }

  test('sheetIds selects sheets by id in workbook order', async () => {
    const full = await xlsxEngine.renderPdf(workbook());
    expect((full.metadata['pdf'] as Record<string, unknown>)['pageCount']).toBe(2);
    const result = await xlsxEngine.renderPdf(workbook(), { sheetIds: ['s2'] });
    const meta = result.metadata['pdf'] as Record<string, unknown>;
    expect(meta['pageCount']).toBe(1);
    expect(meta['sheets']).toEqual([expect.objectContaining({ id: 's2', name: '汇总', pages: 1 })]);
    expect(meta['pdfOptions']).toEqual({ sheetIds: ['s2'] });
    const { pdf, close } = await openPdf(result.document);
    expect(pdf.numPages).toBe(1);
    // The exported page is the selected sheet, not the first one.
    expect(await pageText(pdf, 1)).toContain('汇总页乙');
    await close();
  });

  test('an unknown sheet id fails honestly instead of exporting nothing', async () => {
    await expect(xlsxEngine.renderPdf(workbook(), { sheetIds: ['s9'] })).rejects.toThrow(
      /sheet s9 does not exist in this workbook/
    );
  });

  test('landscape orientation and explicit margins reshape the page', async () => {
    const result = await xlsxEngine.renderPdf(workbook(), {
      orientation: 'landscape',
      margins: { top: 5, right: 5, bottom: 5, left: 5 }
    });
    const meta = result.metadata['pdf'] as Record<string, unknown>;
    expect(meta['widthPt']).toBeCloseTo(841.9, 0);
    expect(meta['heightPt']).toBeCloseTo(595.3, 0);
    expect(meta['pdfOptions']).toEqual({
      orientation: 'landscape',
      marginsPt: { top: mmToPt(5), right: mmToPt(5), bottom: mmToPt(5), left: mmToPt(5) }
    });
  });
});

// --------------------------------------------------------------- service --

describe('D-05 PDF export options — service dispatch', () => {
  test('options are format-scoped before dispatch', async () => {
    const { service } = makeService();
    const documentId = await createDocx(service, '格式作用域');
    await expect(exportPdf(service, documentId, { sheetIds: ['s1'] })).rejects.toThrow(
      /word PDF export has no sheets/
    );
    const deck = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ title: '幻灯范围', theme: 'business' }),
      'd05-deck'
    )) as { documentId: string };
    await expect(exportPdf(service, deck.documentId, { orientation: 'landscape' })).rejects.toThrow(
      /supports pageRange only/
    );
    const sheet = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'xlsx', title: '表格范围', theme: 'blank' }),
      'd05-sheet'
    )) as { documentId: string };
    await expect(
      exportPdf(service, sheet.documentId, { pageRange: { from: 1, to: 1 } })
    ).rejects.toThrow(/selects sheets with sheetIds/);
  });

  test('a kernel verdict naming a user mistake stays a request error, not an outage', async () => {
    const { service, attachments } = makeService();
    const documentId = await createDocx(service, '陈旧范围');
    // The document has one page; the range names page 5 — the renderer alone
    // knows the laid-out total, so the refusal must surface as invalid_request
    // with the export diagnosis, never as compute_unavailable.
    const failure = await exportPdf(service, documentId, {
      pageRange: { from: 5, to: 5 }
    }).catch((error: unknown) => error);
    expect(failure).toMatchObject({
      code: 'invalid_request',
      details: { operation: 'export', stage: 'layout', diagnosis: 'unsupported', retryable: false }
    });
    expect((failure as Error).message).toMatch(/exceeds the document's 1 pages/);
    expect(attachments.published).toEqual([]);
  });

  test('options ride the receipt and change the content-addressed publication id', async () => {
    const { service, attachments } = makeService();
    const documentId = await createDocx(service, '确定性');

    const full = (await exportPdf(service, documentId, undefined, 'd05-full')) as {
      attachmentId: string;
      pdf: Record<string, unknown>;
    };
    expect(full.attachmentId).toMatch(/^office-export-[0-9a-f]{40}$/);
    expect(full.pdf['pdfOptions']).toBeUndefined();

    const replay = (await exportPdf(
      service,
      documentId,
      { orientation: 'landscape' },
      'd05-land'
    )) as {
      attachmentId: string;
      pdf: Record<string, unknown>;
    };
    const replaySame = (await exportPdf(
      service,
      documentId,
      { orientation: 'landscape' },
      'd05-land'
    )) as { attachmentId: string };
    // Same options replay to the same artifact; a different variant is a
    // different publication; the option-free export keeps its own id.
    expect(replaySame.attachmentId).toBe(replay.attachmentId);
    expect(replay.attachmentId).not.toBe(full.attachmentId);
    expect(attachments.published).toHaveLength(2);
    expect(replay.pdf['pdfOptions']).toEqual({ orientation: 'landscape' });
  });

  test('argument shape failures are named, not generic', async () => {
    const { service } = makeService();
    const documentId = await createDocx(service, '形状校验');
    await expect(exportPdf(service, documentId, { pageRange: { from: 2, to: 1 } })).rejects.toThrow(
      /from ≤ to/
    );
    await expect(exportPdf(service, documentId, { paper: 'A3' })).rejects.toThrow(/Remove paper/);
    await expect(exportPdf(service, documentId, {})).rejects.toThrow(
      /options were given but empty/
    );
    await expect(
      exportPdf(service, documentId, { margins: { top: 4, right: 5, bottom: 5, left: 5 } })
    ).rejects.toThrow(/millimeters between 5 and 50/);
  });
});
