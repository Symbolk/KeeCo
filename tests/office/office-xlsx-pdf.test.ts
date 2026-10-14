import { describe, expect, test } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { XlsxFormatEngine } from '../../packages/office/src/xlsx-format.js';
import { formatSheetDisplayValue } from '../../packages/office/src/xlsx-pdf.js';

const engine = new XlsxFormatEngine();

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

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** The D-05 fixture: a budget sheet with the built-in number formats the
 *  toolbar offers, a missing font, a merged title band, custom dimensions and
 *  an active filter hiding one row — everything the grid renderer must carry
 *  into the PDF honestly. */
function budgetWorkbook(): Uint8Array {
  const created = engine.create('预算', '', true);
  return engine.apply(created.document, [
    { type: 'setTableCell', sheetId: 's1', cell: 'A1', value: '季度' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B1', value: '占比' },
    { type: 'setTableCell', sheetId: 's1', cell: 'C1', value: '日期' },
    { type: 'setTableCell', sheetId: 's1', cell: 'D1', value: '金额' },
    { type: 'setCellStyle', sheetId: 's1', cell: 'A1', style: { bold: true } },
    { type: 'setTableCell', sheetId: 's1', cell: 'A2', value: '一季度' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B2', number: 0.25 },
    { type: 'setCellStyle', sheetId: 's1', cell: 'B2', style: { numberFormat: '0%' } },
    { type: 'setTableCell', sheetId: 's1', cell: 'C2', number: 44927 },
    { type: 'setCellStyle', sheetId: 's1', cell: 'C2', style: { numberFormat: 'yyyy-mm-dd' } },
    { type: 'setTableCell', sheetId: 's1', cell: 'D2', number: 1234.5 },
    { type: 'setCellStyle', sheetId: 's1', cell: 'D2', style: { numberFormat: '#,##0.00' } },
    { type: 'setTableCell', sheetId: 's1', cell: 'E2', value: '缺字体' },
    { type: 'setCellStyle', sheetId: 's1', cell: 'E2', style: { fontName: 'KeeCoMissingFont' } },
    { type: 'mergeCells', sheetId: 's1', range: 'A4:B4' },
    { type: 'setTableCell', sheetId: 's1', cell: 'A4', value: '合并标题' },
    { type: 'setColumnWidth', sheetId: 's1', column: 'C', width: 18 },
    { type: 'setRowHeight', sheetId: 's1', row: 3, height: 28 },
    { type: 'setTableCell', sheetId: 's1', cell: 'A5', value: '甲' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B5', number: 1 },
    { type: 'setTableCell', sheetId: 's1', cell: 'A6', value: '乙' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B6', number: 2 },
    { type: 'filterRange', sheetId: 's1', range: 'A5:B6', column: 1, values: ['甲'] }
  ]).document;
}

describe('Excel PDF export (D-05 / FLOW-AT-15)', () => {
  test('lays out the visible grid with client display semantics and a per-sheet receipt', async () => {
    const content = budgetWorkbook();
    // The filter is active on the source before the export ever runs.
    expect(engine.inspect(content).metadata).toMatchObject({
      sheets: [{ hiddenRows: [6] }]
    });
    const result = await engine.renderPdf(content);
    expect(result.document[0]).toBe(0x25); // %PDF
    const meta = result.metadata['pdf'] as Record<string, unknown>;
    expect(meta).toMatchObject({
      pageCount: 1,
      widthPt: 595.3,
      heightPt: 841.9,
      sheets: [{ id: 's1', name: '数据', pages: 1, rows: 5, columns: 5 }]
    });
    // The missing family is reported, never silently swallowed.
    expect(meta['substitutedFonts']).toContain('KeeCoMissingFont');
    expect(meta['unsupported']).toEqual([]);
    // The source workbook stays authoritative: export is read-only.
    expect(result.document).not.toBe(content);
    const { pdf, close } = await openPdf(result.document);
    expect(pdf.numPages).toBe(1);
    const text = await pageText(pdf, 1);
    // Sheet band, header labels and every formatted display value render.
    expect(text).toContain('数据');
    expect(text).toContain('季度');
    expect(text).toContain('一季度');
    expect(text).toContain('25%');
    expect(text).toContain('2023-01-01');
    expect(text).toContain('1,234.50');
    expect(text).toContain('缺字体');
    // The merged anchor draws once across its span.
    expect(occurrences(text, '合并标题')).toBe(1);
    // Raw stored values never leak under a modeled number format.
    expect(text).not.toContain('0.25');
    expect(text).not.toContain('44927');
    expect(text).not.toContain('1234.5');
    // Hidden rows are omitted exactly like the visible grid.
    expect(text).not.toContain('乙');
    await close();
  });

  test('paginates wide sheets across column bands with a continuation band title', async () => {
    const created = engine.create('宽表', '', true);
    const commands: Array<Record<string, unknown>> = [];
    // 40 default columns ≈ 68pt each exceed the ~507pt grid width, so the
    // sheet must split into multiple horizontal pages.
    for (let column = 1; column <= 40; column += 1)
      commands.push({
        type: 'setTableCell',
        sheetId: 's1',
        cell: `${columnName(column)}1`,
        value: `列${column}`
      });
    const wide = engine.apply(created.document, commands);
    const result = await engine.renderPdf(wide.document);
    const meta = result.metadata['pdf'] as {
      pageCount: number;
      sheets: Array<{ pages: number; columns: number }>;
    };
    expect(meta.sheets[0]!.columns).toBe(40);
    expect(meta.pageCount).toBe(meta.sheets[0]!.pages);
    expect(meta.pageCount).toBeGreaterThan(1);
    const { pdf, close } = await openPdf(result.document);
    expect(pdf.numPages).toBe(meta.pageCount);
    const first = await pageText(pdf, 1);
    const last = await pageText(pdf, meta.pageCount);
    // The first band carries the plain sheet name, later bands the
    // continuation marker — every page still names its sheet. (pdfjs NFKC
    // folds the full-width parens, so compare against the folded form.)
    expect(first).toContain('数据');
    expect(first).not.toContain('数据(续)');
    expect(last).toContain('数据(续)');
    // Columns beyond the geometry window honestly report that their sizes
    // came from the sheet defaults, not explicit settings.
    expect(meta.sheets[0]).toMatchObject({ columns: 40, geometryWindowed: true });
    // Column content splits across bands: the first page holds the leading
    // columns, the last page the trailing ones, and neither holds everything.
    expect(first).toContain('列1');
    expect(first).not.toContain('列40');
    expect(last).toContain('列40');
    await close();
  });

  test('formatSheetDisplayValue mirrors the client number-format semantics', () => {
    expect(formatSheetDisplayValue('0.25', { numberFormat: '0%' })).toBe('25%');
    expect(formatSheetDisplayValue('0.25', { numberFormat: '0.00%' })).toBe('25.00%');
    expect(formatSheetDisplayValue('44927', { numberFormat: 'yyyy-mm-dd' })).toBe('2023-01-01');
    expect(formatSheetDisplayValue('1234.5', { numberFormat: '#,##0.00' })).toBe('1,234.50');
    expect(formatSheetDisplayValue('1234.5', { numberFormat: '#,##0' })).toBe('1,235');
    expect(formatSheetDisplayValue('42', { numberFormatId: 2 })).toBe('42.00');
    expect(formatSheetDisplayValue('9.6', { numberFormatId: 1 })).toBe('10');
    // Excel stores the grouping codes as builtin ids 3/4.
    expect(formatSheetDisplayValue('1234.5', { numberFormatId: 4 })).toBe('1,234.50');
    expect(formatSheetDisplayValue('1234.5', { numberFormatId: 3 })).toBe('1,235');
    // Codes we do not model fall back to the stored value.
    expect(formatSheetDisplayValue('42', { numberFormat: '"$"#,##0.00' })).toBe('42');
    // Non-numeric stored values never invent a rendering.
    expect(formatSheetDisplayValue('abc', { numberFormat: '0.00' })).toBe('abc');
    expect(formatSheetDisplayValue('42', {})).toBe('42');
  });

  test('workbooks beyond the page budget fail honestly instead of truncating', async () => {
    let content = engine.create('超长表格', '', true).document;
    content = engine.apply(content, [
      { type: 'addSheet', name: '表二' },
      { type: 'addSheet', name: '表三' },
      { type: 'addSheet', name: '表四' },
      { type: 'addSheet', name: '表五' }
    ]).document;
    // Five sheets × 50 max-height rows: a merged column A1:A50 anchors each
    // sheet's rendered extent without content, and 409pt rows (the Excel
    // maximum) put each on its own page — 250 grid pages, over the budget.
    for (let sheet = 1; sheet <= 5; sheet += 1) {
      const sheetId = `s${sheet}`;
      const commands: Array<Record<string, unknown>> = [
        { type: 'mergeCells', sheetId, range: 'A1:A50' }
      ];
      for (let row = 1; row <= 50; row += 1)
        commands.push({ type: 'setRowHeight', sheetId, row, height: 409 });
      content = engine.apply(content, commands).document;
    }
    await expect(engine.renderPdf(content)).rejects.toThrow(/page budget/);
  });
});

function columnName(column: number): string {
  let name = '';
  for (let value = column; value > 0; value = Math.floor((value - 1) / 26))
    name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  return name;
}
