import { describe, expect, test } from 'vitest';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PNG } from 'pngjs';
import { DocxFormatEngine } from '../../packages/office/src/docx-format.js';

const engine = new DocxFormatEngine();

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
  // Skia's ToUnicode maps glyphs shared with Kangxi radicals back to the
  // radical codepoint (⼀ for 一), so fold compatibility variants before
  // comparing — the drawn glyphs are the correct CJK ideographs.
  return content.items
    .map((item) => ('str' in item ? item.str : ''))
    .join('')
    .normalize('NFKC');
}

function tinyPng(width = 12, height = 9): Uint8Array {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const idx = (png.width * y + x) << 2;
      png.data[idx] = 30;
      png.data[idx + 1] = 120;
      png.data[idx + 2] = 200;
      png.data[idx + 3] = 255;
    }
  return new Uint8Array(PNG.sync.write(png));
}

function composedDocument(
  title: string,
  paragraphs: string[]
): { content: Uint8Array; blocks: Array<Record<string, unknown>> } {
  const content = engine.compose(engine.create(title, '', true).document, {
    kind: 'docx',
    title,
    replaceExisting: true,
    blocks: paragraphs.map((text) => ({ type: 'paragraph' as const, text }))
  }).document;
  return {
    content,
    blocks: engine.inspect(content).metadata['blocks'] as Array<Record<string, unknown>>
  };
}

describe('Word PDF export (W-08 / FLOW-AT-10)', () => {
  test('exports page size, orientation and margins from the section and never rewrites the source', async () => {
    const created = engine.create('版式核对', '', true);
    const result = await engine.renderPdf(created.document);
    expect(result.document[0]).toBe(0x25); // %PDF
    const meta = result.metadata['pdf'] as Record<string, unknown>;
    expect(meta).toMatchObject({
      pageCount: 1,
      widthPt: 595.3,
      heightPt: 841.9,
      orientation: 'portrait',
      unsupported: []
    });
    // FLOW-AT-10: the template declares 宋体, which this host lacks — the
    // substitution is reported, never silently swallowed.
    expect(meta['substitutedFonts']).toContain('宋体');
    // The source package stays authoritative: export is read-only.
    expect(result.document).not.toBe(created.document);
    const { pdf, close } = await openPdf(result.document);
    expect(pdf.numPages).toBe(1);
    const view = (await pdf.getPage(1)).getViewport({ scale: 1 });
    expect(view.width).toBeCloseTo(595.3, 0);
    expect(view.height).toBeCloseTo(841.9, 0);
    await close();
  });

  test('paginates explicit page breaks with repeated decorations and live page numbers', async () => {
    const { content, blocks } = composedDocument('分页报告', ['第一页内容。', '第二页段落。']);
    const second = blocks.find((block) => block['text'] === '第二页段落。')!['blockId'] as string;
    const applied = engine.apply(content, [
      { type: 'setParagraphStyle', blockId: second, pageBreakBefore: true },
      {
        type: 'setPageDecorations',
        header: { text: '公司文件', align: 'center' },
        footer: { text: '', align: 'left', pageNumbers: true }
      }
    ]);
    const result = await engine.renderPdf(applied.document);
    expect(result.metadata['pdf']).toMatchObject({ pageCount: 2 });
    const { pdf, close } = await openPdf(result.document);
    const first = await pageText(pdf, 1);
    const secondPage = await pageText(pdf, 2);
    // FLOW-AT-10: content and pagination influence are visible in the copy.
    expect(first).toContain('第一页内容');
    expect(first).not.toContain('第二页段落');
    expect(secondPage).toContain('第二页段落');
    // Decorations repeat on every page; the PAGE field renders per page.
    expect(first).toContain('公司文件');
    expect(secondPage).toContain('公司文件');
    // The digits 1/2 only enter these pages through the live PAGE field.
    expect(first).toContain('1');
    expect(first).not.toContain('2');
    expect(secondPage).toContain('2');
    await close();
  });

  test('titlePg renders the first-page header on page 1 only, without default bleed', async () => {
    const { content, blocks } = composedDocument('双页眉报告', ['首页正文。', '次页正文。']);
    const second = blocks.find((block) => block['text'] === '次页正文。')!['blockId'] as string;
    const applied = engine.apply(content, [
      { type: 'setParagraphStyle', blockId: second, pageBreakBefore: true },
      {
        type: 'setPageDecorations',
        header: { text: '默认页眉', align: 'center' },
        differentFirstPage: true,
        firstHeader: { text: '首页页眉', align: 'center' }
      }
    ]);
    const result = await engine.renderPdf(applied.document);
    expect(result.metadata['pdf']).toMatchObject({ pageCount: 2 });
    const { pdf, close } = await openPdf(result.document);
    const first = (await pageText(pdf, 1)).normalize('NFKC');
    const secondPage = (await pageText(pdf, 2)).normalize('NFKC');
    // Page 1 shows the first reference, never the default one; page 2 the
    // reverse — Word's 首页不同 semantics carried into the PDF copy.
    expect(first).toContain('首页页眉');
    expect(first).not.toContain('默认页眉');
    expect(secondPage).toContain('默认页眉');
    expect(secondPage).not.toContain('首页页眉');
    await close();
    // With titlePg on but no first reference at all, page 1 carries no
    // header — content is never invented from the default.
    const bare = engine.apply(content, [
      { type: 'setParagraphStyle', blockId: second, pageBreakBefore: true },
      {
        type: 'setPageDecorations',
        header: { text: '默认页眉' },
        differentFirstPage: true
      }
    ]);
    const bareResult = await engine.renderPdf(bare.document);
    const barePdf = await openPdf(bareResult.document);
    const bareFirst = (await pageText(barePdf.pdf, 1)).normalize('NFKC');
    expect(bareFirst).not.toContain('默认页眉');
    expect((await pageText(barePdf.pdf, 2)).normalize('NFKC')).toContain('默认页眉');
    await barePdf.close();
  });

  test('evenAndOddHeaders renders the even header on even pages only, without default bleed', async () => {
    const { content, blocks } = composedDocument('奇偶页眉报告', [
      '第一页正文。',
      '第二页正文。',
      '第三页正文。'
    ]);
    const second = blocks.find((block) => block['text'] === '第二页正文。')!['blockId'] as string;
    const third = blocks.find((block) => block['text'] === '第三页正文。')!['blockId'] as string;
    const applied = engine.apply(content, [
      { type: 'setParagraphStyle', blockId: second, pageBreakBefore: true },
      { type: 'setParagraphStyle', blockId: third, pageBreakBefore: true },
      {
        type: 'setPageDecorations',
        header: { text: '默认页眉', align: 'center' },
        evenAndOddHeaders: true,
        evenHeader: { text: '偶数页页眉', align: 'center' }
      }
    ]);
    const result = await engine.renderPdf(applied.document);
    expect(result.metadata['pdf']).toMatchObject({ pageCount: 3 });
    const { pdf, close } = await openPdf(result.document);
    // Odd pages (1-based 1 and 3) keep the default header; the even page
    // switches to the even reference — Word's 奇偶不同 semantics.
    expect((await pageText(pdf, 1)).normalize('NFKC')).toContain('默认页眉');
    const page2 = (await pageText(pdf, 2)).normalize('NFKC');
    expect(page2).toContain('偶数页页眉');
    expect(page2).not.toContain('默认页眉');
    expect((await pageText(pdf, 3)).normalize('NFKC')).toContain('默认页眉');
    await close();
    // With the switch on but no even reference at all, even pages carry no
    // header — content is never invented from the default.
    const bare = engine.apply(content, [
      { type: 'setParagraphStyle', blockId: second, pageBreakBefore: true },
      { type: 'setParagraphStyle', blockId: third, pageBreakBefore: true },
      {
        type: 'setPageDecorations',
        header: { text: '默认页眉' },
        evenAndOddHeaders: true
      }
    ]);
    const bareResult = await engine.renderPdf(bare.document);
    const barePdf = await openPdf(bareResult.document);
    expect((await pageText(barePdf.pdf, 2)).normalize('NFKC')).not.toContain('默认页眉');
    expect((await pageText(barePdf.pdf, 3)).normalize('NFKC')).toContain('默认页眉');
    await barePdf.close();
  });

  test('reports substituted fonts instead of silently rendering a missing family', async () => {
    const { content, blocks } = composedDocument('字体核对', ['字体核对文本']);
    const target = blocks.find((block) => block['text'] === '字体核对文本')!['blockId'] as string;
    const applied = engine.apply(content, [
      { type: 'setRunStyle', blockId: target, start: 0, count: 2, fontLatin: 'KeeCoMissingFont' }
    ]);
    const result = await engine.renderPdf(applied.document);
    const meta = result.metadata['pdf'] as {
      substitutedFonts: string[];
      availableFonts: string[];
    };
    expect(meta.substitutedFonts).toContain('KeeCoMissingFont');
    // The receipt also names host-verified replacement candidates: every
    // entry is loadable by the renderer and none is itself substituted.
    const { GlobalFonts } = await import('@napi-rs/canvas');
    expect(Array.isArray(meta.availableFonts)).toBe(true);
    expect(new Set(meta.availableFonts).size).toBe(meta.availableFonts.length);
    for (const family of meta.availableFonts) {
      expect(GlobalFonts.has(family)).toBe(true);
      expect(meta.substitutedFonts).not.toContain(family);
    }
    // The export still renders the text through the fallback stack.
    const { pdf, close } = await openPdf(result.document);
    expect(await pageText(pdf, 1)).toContain('字体核对');
    await close();
  });

  test('carries images into the copy without dangling resources', async () => {
    const { content, blocks } = composedDocument('资源核对', ['资源核对文本']);
    const target = blocks.find((block) => block['text'] === '资源核对文本')!['blockId'] as string;
    const applied = engine.apply(
      content,
      [
        { type: 'insertImage', assetId: 'logo-1', name: 'Logo' },
        { type: 'insertHyperlink', blockId: target, start: 0, count: 4, url: 'https://example.com' }
      ],
      undefined,
      new Map([['logo-1', tinyPng()]])
    );
    const result = await engine.renderPdf(applied.document);
    expect(result.metadata['pdf']).toMatchObject({ unsupported: [] });
    const { pdf, close } = await openPdf(result.document);
    expect(await pageText(pdf, 1)).toContain('资源核对');
    // The image is drawn as a real XObject, not a dangling reference.
    const operators = await (await pdf.getPage(1)).getOperatorList();
    expect(operators.fnArray).toContain(OPS.paintImageXObject);
    await close();
  });

  test('overlong documents fail honestly instead of truncating silently', async () => {
    const { content, blocks } = composedDocument(
      '超长文档',
      Array.from({ length: 220 }, (_, index) => `第${index + 1}段`)
    );
    // Break before every paragraph past the first: 219 forced pages plus the
    // first exceeds the 200-page budget, so the export must fail explicitly.
    const commands = blocks
      .filter((block) => block['type'] === 'paragraph')
      .slice(1)
      .map((block) => ({
        type: 'setParagraphStyle',
        blockId: block['blockId'] as string,
        pageBreakBefore: true
      }));
    let applied = content;
    for (let index = 0; index < commands.length; index += 100) {
      applied = engine.apply(applied, commands.slice(index, index + 100)).document;
    }
    await expect(engine.renderPdf(applied)).rejects.toThrow(/at most 200 pages/);
  });
});
