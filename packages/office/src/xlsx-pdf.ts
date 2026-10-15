import type { SKRSContext2D } from '@napi-rs/canvas';
import { OfficeError } from '@keeco/office-kernel';
import { mmToPt, type PdfExportOptions } from './pdf-options.js';

/**
 * Excel → PDF conversion over the engine's own inspect view (D-05).
 *
 * An honest grid layout, not a pixel-perfect Excel print clone: every sheet
 * renders as a ruled grid with its stored column widths and row heights, the
 * header gutters (column letters / row numbers) the editor preview shows, and
 * cell values through the same built-in number-format semantics as the client
 * (0.25 shows 25% under '0%'; unmodeled codes fall back to the raw value).
 * Hidden rows are omitted exactly like the visible grid; merged ranges draw
 * once across their span. Columns and rows flow across A4 pages; degradation
 * (substituted fonts) is reported in the metadata instead of being dropped
 * silently.
 */

const MAX_PDF_PAGES = 200;
const FALLBACK_STACK =
  '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Helvetica Neue",sans-serif';
const PAGE_WIDTH_PT = 595.3;
const PAGE_HEIGHT_PT = 841.9;
const MARGIN_PT = 28;
const GUTTER_WIDTH_PT = 32;
const HEADER_HEIGHT_PT = 14;
const SHEET_TITLE_BAND_PT = 16;
const DEFAULT_COLUMN_CHARS = 8.43;
const DEFAULT_ROW_PT = 15;
const CELL_PADDING_PT = 3;
const DEFAULT_FONT_PT = 10;
const MIN_FONT_PT = 6;
const GRID_COLOR = '#dfe3e8';
const GUTTER_COLOR = '#eef1f5';
const GUTTER_TEXT = '#8a94a3';
const BORDER_COLOR = '#7d8794';
/** Excel column width is characters of the default font; the standard
 * character-unit grid is 7 px + 5 px padding at 96 dpi → points. */
const columnPt = (chars: number): number => (chars * 7 + 5) * 0.75;

export interface XlsxPdfCellFormat {
  bold?: boolean | undefined;
  italic?: boolean | undefined;
  fontSizePt?: number | undefined;
  fontName?: string | undefined;
  textColor?: string | undefined;
  fillColor?: string | undefined;
  align?: string | undefined;
  wrapText?: boolean | undefined;
  border?: string | undefined;
  numberFormat?: string | undefined;
  numberFormatId?: number | undefined;
}

export interface XlsxPdfCell {
  cell: string;
  value: string;
  kind?: string | undefined;
  format?: XlsxPdfCellFormat | undefined;
}

export interface XlsxPdfSheet {
  id: string;
  name: string;
  cells?: XlsxPdfCell[] | undefined;
  columnWidths?: Record<string, number> | undefined;
  rowHeights?: Record<number, number> | undefined;
  /** The sheet's declared defaults; rows/columns beyond the inspection
   *  window's geometry entries lay out at these, not guessed constants. */
  defaultColumnWidthChars?: number | undefined;
  defaultRowHeightPt?: number | undefined;
  mergedCells?: string[] | undefined;
  hiddenRows?: number[] | undefined;
}

export interface XlsxPdfMetadata {
  pageCount: number;
  widthPt: number;
  heightPt: number;
  sheets: Array<{
    id: string;
    name: string;
    pages: number;
    rows: number;
    columns: number;
    /** True when the rendered extent reaches beyond the geometry the inspect
     *  window carried, so far rows/columns use the sheet's declared defaults
     *  instead of their explicit settings. */
    geometryWindowed?: boolean;
  }>;
  substitutedFonts: string[];
  unsupported: string[];
  /** D-05: the export options as applied. Absent when none were given. */
  pdfOptions?: {
    sheetIds?: string[];
    orientation?: 'portrait' | 'landscape';
    marginsPt?: { top: number; right: number; bottom: number; left: number };
  };
}

function cellPosition(value: string): { row: number; column: number } | null {
  const match = /^([A-Za-z]{1,3})([1-9][0-9]{0,6})$/.exec(value);
  if (!match) return null;
  let column = 0;
  for (const letter of match[1]!.toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
  const row = Number(match[2]);
  return column <= 16_384 && row <= 1_048_576 ? { row, column } : null;
}

function columnName(column: number): string {
  let value = column;
  let name = '';
  while (value > 0) {
    value -= 1;
    name = String.fromCharCode(65 + (value % 26)) + name;
    value = Math.floor(value / 26);
  }
  return name;
}

/** Built-in number format ids the style layer models by code (client parity).
 *  Ids 3/4 are how Excel stores the two grouping codes. */
const SHEET_NUMBER_FORMAT_CODES: Record<number, string> = {
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%'
};

/** Same display semantics as the client's formatSheetValue: the stored value
 * is formatted for display only; codes we do not model fall back to the raw
 * stored value rather than inventing a rendering. */
export function formatSheetDisplayValue(value: string, format?: XlsxPdfCellFormat): string {
  const code = format?.numberFormat ?? SHEET_NUMBER_FORMAT_CODES[format?.numberFormatId ?? -1];
  if (!code) return value;
  const numeric = Number(value);
  if (value === '' || !Number.isFinite(numeric)) return value;
  switch (code) {
    case '0':
      return String(Math.round(numeric));
    case '0.00':
      return numeric.toFixed(2);
    case '0%':
      return `${Math.round(numeric * 100)}%`;
    case '0.00%':
      return `${(numeric * 100).toFixed(2)}%`;
    case '#,##0':
      return Math.round(numeric).toLocaleString('en-US');
    case '#,##0.00':
      return numeric.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      });
    case 'yyyy-mm-dd': {
      // Excel 1900 serial dates; serials ≤ 60 straddle the fake 1900 leap day.
      const days = numeric > 60 ? numeric - 25569 : numeric - 25568;
      const date = new Date(days * 86_400_000);
      const pad = (part: number): string => String(part).padStart(2, '0');
      return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
    }
    default:
      return value;
  }
}

interface MergedRange {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface PreparedSheet {
  source: XlsxPdfSheet;
  byAddress: Map<string, XlsxPdfCell>;
  merged: MergedRange[];
  covered: Set<string>;
  hidden: Set<number>;
  lastRow: number;
  lastColumn: number;
}

function prepareSheet(sheet: XlsxPdfSheet): PreparedSheet {
  const byAddress = new Map<string, XlsxPdfCell>();
  for (const cell of sheet.cells ?? []) byAddress.set(cell.cell, cell);
  const merged: MergedRange[] = [];
  const covered = new Set<string>();
  for (const entry of sheet.mergedCells ?? []) {
    const parts = entry.split(':');
    const first = cellPosition(parts[0] ?? '');
    const last = cellPosition(parts[1] ?? parts[0] ?? '');
    if (!first || !last || last.row < first.row || last.column < first.column) continue;
    merged.push({ left: first.column, top: first.row, right: last.column, bottom: last.row });
    for (let row = first.row; row <= last.row; row += 1)
      for (let column = first.column; column <= last.column; column += 1)
        if (row !== first.row || column !== first.column) covered.add(`${row}:${column}`);
  }
  const hidden = new Set(sheet.hiddenRows ?? []);
  // The rendered extent is the visible used range: content or merge anchors
  // define the last row/column; hidden rows stay addressable but invisible.
  let lastRow = 0;
  let lastColumn = 0;
  for (const cell of sheet.cells ?? []) {
    const position = cellPosition(cell.cell);
    if (!position || hidden.has(position.row) || covered.has(`${position.row}:${position.column}`))
      continue;
    lastRow = Math.max(lastRow, position.row);
    lastColumn = Math.max(lastColumn, position.column);
  }
  for (const range of merged)
    if (!hidden.has(range.top)) {
      lastRow = Math.max(lastRow, range.bottom);
      lastColumn = Math.max(lastColumn, range.right);
    }
  if (lastRow === 0 || lastColumn === 0) {
    // A completely empty sheet still renders one empty grid page.
    lastRow = 1;
    lastColumn = 1;
  }
  return { source: sheet, byAddress, merged, covered, hidden, lastRow, lastColumn };
}

/** One page's worth of grid: a horizontal band of columns against a band of
 * rows. The grid is position-addressed, it never reflows like text — a page
 * is fully described by its column/row ranges. */
interface GridPage {
  sheet: PreparedSheet;
  columns: Array<{ column: number; widthPt: number }>;
  rows: Array<{ row: number; heightPt: number }>;
  continuation: boolean;
}

export async function renderXlsxPdf(
  sheets: XlsxPdfSheet[],
  title: string,
  options?: PdfExportOptions
): Promise<{ bytes: Uint8Array; metadata: XlsxPdfMetadata }> {
  if (sheets.length === 0) throw new OfficeError('packageInvalid', 'Workbook has no sheets.');
  // D-05: sheet selection keeps workbook order (never the caller's), and an
  // unknown id is a user error, not a render failure.
  let selected = sheets;
  if (options?.sheetIds) {
    const byId = new Map(sheets.map((sheet) => [sheet.id, sheet]));
    const known = options.sheetIds.filter((id) => {
      if (byId.has(id)) return true;
      throw new OfficeError(
        'operationInvalid',
        `office: sheet ${id} does not exist in this workbook`
      );
    });
    selected = known.map((id) => byId.get(id)!);
    if (selected.length === 0) throw new OfficeError('packageInvalid', 'Workbook has no sheets.');
  }
  const { PDFDocument, GlobalFonts, createCanvas } = await import('@napi-rs/canvas');
  const measure = createCanvas(1, 1).getContext('2d');

  const substituted = new Set<string>();
  const fontFor = (cell: XlsxPdfCell): string => {
    const family = cell.format?.fontName;
    const size = Math.max(MIN_FONT_PT, cell.format?.fontSizePt ?? DEFAULT_FONT_PT);
    if (family && !GlobalFonts.has(family)) substituted.add(family);
    const stack =
      family && !substituted.has(family) ? `"${family}",${FALLBACK_STACK}` : FALLBACK_STACK;
    return `${cell.format?.bold ? 'bold ' : ''}${size}px ${stack}`;
  };

  // D-05: page setup — orientation normalizes A4, margins replace the default.
  const pageWidthPt =
    options?.orientation === 'landscape'
      ? Math.max(PAGE_WIDTH_PT, PAGE_HEIGHT_PT)
      : Math.min(PAGE_WIDTH_PT, PAGE_HEIGHT_PT);
  const pageHeightPt =
    options?.orientation === 'landscape'
      ? Math.min(PAGE_WIDTH_PT, PAGE_HEIGHT_PT)
      : Math.max(PAGE_WIDTH_PT, PAGE_HEIGHT_PT);
  const marginTopPt = options?.margins ? mmToPt(options.margins.top) : MARGIN_PT;
  const marginRightPt = options?.margins ? mmToPt(options.margins.right) : MARGIN_PT;
  const marginBottomPt = options?.margins ? mmToPt(options.margins.bottom) : MARGIN_PT;
  const marginLeftPt = options?.margins ? mmToPt(options.margins.left) : MARGIN_PT;

  const gridWidth = pageWidthPt - marginLeftPt - marginRightPt - GUTTER_WIDTH_PT;
  const gridHeight =
    pageHeightPt - marginTopPt - marginBottomPt - HEADER_HEIGHT_PT - SHEET_TITLE_BAND_PT;
  const pages: GridPage[] = [];
  const sheetSummaries: XlsxPdfMetadata['sheets'] = [];

  for (const prepared of selected.map(prepareSheet)) {
    const widths = prepared.source.columnWidths ?? {};
    const heights = prepared.source.rowHeights ?? {};
    // Geometry entries only cover the inspection window; anything beyond
    // renders at the sheet's declared defaults, reported as geometryWindowed.
    const defaultWidthChars = prepared.source.defaultColumnWidthChars ?? DEFAULT_COLUMN_CHARS;
    const defaultHeightPt = prepared.source.defaultRowHeightPt ?? DEFAULT_ROW_PT;
    const geometryRows = Object.keys(heights).length;
    const geometryColumns = Object.keys(widths).length;
    const columnWidthPt = (column: number): number =>
      columnPt(widths[columnName(column)] ?? defaultWidthChars);
    const rowHeightPt = (row: number): number => heights[row] ?? defaultHeightPt;
    const visibleRows: number[] = [];
    for (let row = 1; row <= prepared.lastRow; row += 1)
      if (!prepared.hidden.has(row)) visibleRows.push(row);

    // Column bands: consume columns until the page width is exhausted, then
    // wrap to a new page; a single column wider than a page takes its own
    // page, honestly truncated to the page width.
    const columnBands: Array<Array<{ column: number; widthPt: number }>> = [];
    let band: Array<{ column: number; widthPt: number }> = [];
    let usedWidth = 0;
    for (let column = 1; column <= prepared.lastColumn; column += 1) {
      const widthPt = Math.min(columnWidthPt(column), gridWidth);
      if (usedWidth + widthPt > gridWidth && band.length > 0) {
        columnBands.push(band);
        band = [];
        usedWidth = 0;
      }
      band.push({ column, widthPt });
      usedWidth += widthPt;
    }
    if (band.length > 0) columnBands.push(band);

    let sheetPages = 0;
    for (const columns of columnBands) {
      let rowBand: number[] = [];
      let usedHeight = 0;
      const flush = (): void => {
        if (rowBand.length === 0) return;
        pages.push({
          sheet: prepared,
          columns,
          rows: rowBand.map((row) => ({ row, heightPt: rowHeightPt(row) })),
          continuation: sheetPages > 0
        });
        sheetPages += 1;
        rowBand = [];
        usedHeight = 0;
      };
      for (const row of visibleRows) {
        const heightPt = rowHeightPt(row);
        if (usedHeight + heightPt > gridHeight && rowBand.length > 0) flush();
        rowBand.push(row);
        usedHeight += heightPt;
      }
      flush();
    }
    sheetSummaries.push({
      id: prepared.source.id,
      name: prepared.source.name,
      pages: sheetPages,
      rows: visibleRows.length,
      columns: prepared.lastColumn,
      ...(prepared.lastRow > geometryRows || prepared.lastColumn > geometryColumns
        ? { geometryWindowed: true }
        : {})
    });
  }

  if (pages.length > MAX_PDF_PAGES)
    throw new OfficeError(
      'unsupportedFeature',
      `Spreadsheet exceeds the PDF page budget (${pages.length} > ${MAX_PDF_PAGES}).`
    );

  /** Draw one cell's text inside a clipped rect (fill drawn by the caller). */
  const drawCellText = (
    ctx: SKRSContext2D,
    cell: XlsxPdfCell | undefined,
    x: number,
    y: number,
    widthPt: number,
    heightPt: number
  ): void => {
    if (!cell) return;
    const display = formatSheetDisplayValue(cell.value, cell.format);
    if (display === '') return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, widthPt, heightPt);
    ctx.clip();
    const font = fontFor(cell);
    measure.font = font;
    const textWidth = measure.measureText(display).width;
    const align = cell.format?.align ?? (cell.kind === 'number' ? 'right' : 'left');
    ctx.font = font;
    ctx.fillStyle = cell.format?.textColor ?? '#1f2328';
    ctx.textBaseline = 'middle';
    if (align === 'right') {
      ctx.textAlign = 'right';
      ctx.fillText(display, x + widthPt - CELL_PADDING_PT, y + heightPt / 2 + 0.5);
    } else if (align === 'center') {
      ctx.textAlign = 'center';
      ctx.fillText(display, x + widthPt / 2, y + heightPt / 2 + 0.5);
    } else {
      ctx.textAlign = 'left';
      // No-measure fallback keeps left alignment exact without trusting the
      // measured width; the clip handles overflow either way.
      void textWidth;
      ctx.fillText(display, x + CELL_PADDING_PT, y + heightPt / 2 + 0.5);
    }
    ctx.restore();
  };

  const pdf = new PDFDocument(title !== '' ? { title } : undefined);
  for (const page of pages) {
    const ctx = pdf.beginPage(pageWidthPt, pageHeightPt) as SKRSContext2D;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageWidthPt, pageHeightPt);
    const originX = marginLeftPt;
    const originY = marginTopPt;
    const gridWidthPt = page.columns.reduce((sum, column) => sum + column.widthPt, 0);

    // Sheet name band above the grid (every page names its sheet).
    ctx.font = `bold 11px ${FALLBACK_STACK}`;
    ctx.fillStyle = '#1f2328';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(
      page.continuation ? `${page.sheet.source.name}（续）` : page.sheet.source.name,
      originX,
      originY + 8
    );

    const gridTop = originY + SHEET_TITLE_BAND_PT;
    const columnX = (index: number): number =>
      originX +
      GUTTER_WIDTH_PT +
      page.columns.slice(0, index).reduce((sum, column) => sum + column.widthPt, 0);
    const rowY = (index: number): number =>
      gridTop +
      HEADER_HEIGHT_PT +
      page.rows.slice(0, index).reduce((sum, row) => sum + row.heightPt, 0);
    const gridBottom = rowY(page.rows.length);
    const rightEdge = columnX(page.columns.length);

    // Header gutters: column letters on every page, row numbers per visible row.
    ctx.fillStyle = GUTTER_COLOR;
    ctx.fillRect(originX, gridTop, GUTTER_WIDTH_PT + gridWidthPt, HEADER_HEIGHT_PT);
    ctx.fillRect(originX, gridTop, GUTTER_WIDTH_PT, gridBottom - gridTop);
    ctx.font = `9px ${FALLBACK_STACK}`;
    ctx.fillStyle = GUTTER_TEXT;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (const [index, column] of page.columns.entries())
      ctx.fillText(
        columnName(column.column),
        columnX(index) + column.widthPt / 2,
        gridTop + HEADER_HEIGHT_PT / 2
      );
    ctx.textAlign = 'right';
    for (const [index, row] of page.rows.entries())
      ctx.fillText(String(row.row), originX + GUTTER_WIDTH_PT - 4, rowY(index) + row.heightPt / 2);

    // Merged ranges draw once across their visible span when the anchor is on
    // this page; their member cells are skipped below.
    const mergeSpans = new Set<string>();
    for (const range of page.sheet.merged) {
      if (page.sheet.hidden.has(range.top)) continue;
      const anchorRow = page.rows.findIndex((row) => row.row === range.top);
      const anchorColumn = page.columns.findIndex((column) => column.column === range.left);
      if (anchorRow < 0 || anchorColumn < 0) continue;
      const rowSpan = page.rows.findIndex((row) => row.row === range.bottom);
      const columnSpan = page.columns.findIndex((column) => column.column === range.right);
      const bottomIndex = rowSpan < 0 ? anchorRow : rowSpan;
      const rightIndex = columnSpan < 0 ? anchorColumn : columnSpan;
      const x = columnX(anchorColumn);
      const y = rowY(anchorRow);
      const widthPt = columnX(rightIndex) + page.columns[rightIndex]!.widthPt - x;
      const heightPt = rowY(bottomIndex) + page.rows[bottomIndex]!.heightPt - y;
      for (let row = range.top; row <= range.bottom; row += 1)
        for (let column = range.left; column <= range.right; column += 1)
          mergeSpans.add(`${row}:${column}`);
      const anchor = page.sheet.byAddress.get(`${columnName(range.left)}${range.top}`);
      if (anchor?.format?.fillColor) {
        ctx.fillStyle = anchor.format.fillColor;
        ctx.fillRect(x, y, widthPt, heightPt);
      }
      drawCellText(ctx, anchor, x, y, widthPt, heightPt);
      ctx.strokeStyle = GRID_COLOR;
      ctx.lineWidth = 0.5;
      ctx.strokeRect(x, y, widthPt, heightPt);
    }

    for (const [rowIndex, row] of page.rows.entries()) {
      for (const [columnIndex, column] of page.columns.entries()) {
        if (mergeSpans.has(`${row.row}:${column.column}`)) continue;
        const cell = page.sheet.byAddress.get(`${columnName(column.column)}${row.row}`);
        if (cell?.format?.fillColor) {
          ctx.fillStyle = cell.format.fillColor;
          ctx.fillRect(columnX(columnIndex), rowY(rowIndex), column.widthPt, row.heightPt);
        }
        drawCellText(ctx, cell, columnX(columnIndex), rowY(rowIndex), column.widthPt, row.heightPt);
      }
    }

    // Grid ruling: light lines everywhere.
    ctx.strokeStyle = GRID_COLOR;
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    for (let index = 0; index <= page.columns.length; index += 1) {
      ctx.moveTo(columnX(index), gridTop);
      ctx.lineTo(columnX(index), gridBottom);
    }
    for (let index = 0; index <= page.rows.length; index += 1) {
      const y = rowY(index);
      ctx.moveTo(originX, y);
      ctx.lineTo(rightEdge, y);
    }
    ctx.moveTo(originX + GUTTER_WIDTH_PT, gridTop);
    ctx.lineTo(originX + GUTTER_WIDTH_PT, gridBottom);
    ctx.stroke();

    // Declared thin borders draw stronger edges on top of the ruling.
    for (const [rowIndex, row] of page.rows.entries()) {
      for (const [columnIndex, column] of page.columns.entries()) {
        if (mergeSpans.has(`${row.row}:${column.column}`)) continue;
        const cell = page.sheet.byAddress.get(`${columnName(column.column)}${row.row}`);
        if (cell?.format?.border !== 'thin') continue;
        ctx.strokeStyle = BORDER_COLOR;
        ctx.lineWidth = 0.8;
        ctx.strokeRect(columnX(columnIndex), rowY(rowIndex), column.widthPt, row.heightPt);
      }
    }
    pdf.endPage();
  }

  return {
    bytes: new Uint8Array(pdf.close()),
    metadata: {
      pageCount: pages.length,
      widthPt: pageWidthPt,
      heightPt: pageHeightPt,
      sheets: sheetSummaries,
      substitutedFonts: [...substituted].sort(),
      unsupported: [],
      ...(options
        ? {
            pdfOptions: {
              ...(options.sheetIds ? { sheetIds: options.sheetIds } : {}),
              ...(options.orientation ? { orientation: options.orientation } : {}),
              ...(options.margins
                ? {
                    marginsPt: {
                      top: mmToPt(options.margins.top),
                      right: mmToPt(options.margins.right),
                      bottom: mmToPt(options.margins.bottom),
                      left: mmToPt(options.margins.left)
                    }
                  }
                : {})
            }
          }
        : {})
    }
  };
}
