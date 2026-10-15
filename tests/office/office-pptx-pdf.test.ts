import { describe, expect, test } from 'vitest';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parseZip, replaceZipParts, writeZip } from '@keeco/office-kernel';
import { createNodeHost } from '@keeco/office-kernel/node-host';
import { pptxEngine } from '../../packages/office/src/formats.js';
import { OoxmlPackage } from '../../packages/office/src/ooxml-package.js';

const host = createNodeHost();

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

function deck(): Uint8Array {
  const created = pptxEngine.create('季度汇报', 'business');
  return pptxEngine.apply(
    created.document,
    [
      { type: 'insertSlide', clientRef: 'points', title: '本季要点' },
      { type: 'insertSlide', clientRef: 'close', title: '结论' }
    ],
    host,
    new Map()
  ).document;
}

describe('PowerPoint PDF export (D-05 / FLOW-AT-16)', () => {
  test('rasterizes every slide through the preview display list with honest metadata', async () => {
    const content = deck();
    const result = await pptxEngine.renderPdf(content);
    expect(result.document[0]).toBe(0x25); // %PDF
    const meta = result.metadata['pdf'] as Record<string, unknown>;
    expect(meta).toMatchObject({
      pageCount: 3,
      hiddenSlides: 0,
      rasterized: true,
      substitutedFonts: [],
      unsupported: []
    });
    // Slide pixels are 96 dpi; PDF pages are 72 dpi points (960×540 → 720×405).
    const pages = meta['pages'] as Array<{ widthPt: number; heightPt: number }>;
    expect(pages).toHaveLength(3);
    for (const page of pages) {
      expect(page.widthPt).toBeCloseTo(720, 0);
      expect(page.heightPt).toBeCloseTo(405, 0);
    }
    // The export is read-only: the source package bytes are untouched.
    expect(result.document).not.toBe(content);
    const { pdf, close } = await openPdf(result.document);
    expect(pdf.numPages).toBe(3);
    for (const pageNumber of [1, 2, 3]) {
      const view = (await pdf.getPage(pageNumber)).getViewport({ scale: 1 });
      expect(view.width).toBeCloseTo(720, 0);
      expect(view.height).toBeCloseTo(405, 0);
      // Each page is one real rasterized slide image, not a blank page.
      const operators = await (await pdf.getPage(pageNumber)).getOperatorList();
      expect(operators.fnArray).toContain(OPS.paintImageXObject);
    }
    // Honest rasterization: the slide text is in the image, so the PDF has no
    // selectable text layer pretending to be vector output.
    for (const pageNumber of [1, 2, 3]) expect(await pageText(pdf, pageNumber)).toBe('');
    // A kernel-created deck declares no core title, so the PDF honestly has
    // none either — the title never gets invented.
    const info = (await pdf.getMetadata()).info as { Title?: string };
    expect(info.Title).toBeUndefined();
    await close();
  });

  test('carries a declared core title into the PDF metadata', async () => {
    // A deck saved by a real editor carries docProps/core.xml; inject one the
    // way an imported package would (part + content type + relationship).
    const created = deck();
    const parsed = parseZip(created);
    const decode = (name: string): string =>
      new TextDecoder().decode(new OoxmlPackage(created).part(name));
    const types = decode('[Content_Types].xml').replace(
      '</Types>',
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'
    );
    const rels = decode('_rels/.rels').replace(
      '</Relationships>',
      '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'
    );
    const core =
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>外发演示</dc:title></cp:coreProperties>';
    const encoder = new TextEncoder();
    const withCore = writeZip(
      replaceZipParts(parsed, {
        '[Content_Types].xml': encoder.encode(types),
        '_rels/.rels': encoder.encode(rels),
        'docProps/core.xml': encoder.encode(core)
      }).zip
    );
    const result = await pptxEngine.renderPdf(withCore);
    expect(result.metadata['pdf']).toMatchObject({ pageCount: 3, rasterized: true });
    const { pdf, close } = await openPdf(result.document);
    const info = (await pdf.getMetadata()).info as { Title?: string };
    expect(info.Title).toBe('外发演示');
    await close();
  });

  test('decks beyond the page budget fail honestly instead of truncating', async () => {
    let content = pptxEngine.create('超长演示', 'business').document;
    for (let batch = 0; batch < 3; batch += 1) {
      const commands = Array.from({ length: batch === 2 ? 1 : 100 }, (_, index) => ({
        type: 'insertSlide',
        clientRef: `s${batch * 100 + index + 1}`,
        title: `第${batch * 100 + index + 1}页`
      }));
      content = pptxEngine.apply(content, commands, host, new Map()).document;
    }
    // 1 title slide + 201 inserted = 202 visible slides — over the budget.
    await expect(pptxEngine.renderPdf(content)).rejects.toThrow(/page budget/);
  });
});
