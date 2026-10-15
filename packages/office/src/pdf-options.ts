/**
 * PDF export options (D-05 选范围和页面设置).
 *
 * Options are per-format and validated twice: the argument layer checks the
 * structural shape (known keys, types, ranges); the service checks format
 * applicability before dispatch, and the engine re-checks totals it alone
 * knows (a page range cannot exceed the laid-out pages).
 */

export interface PdfPageRange {
  /** 1-based inclusive; indexes the exported unit's final positions — laid-out
   *  Word pages, or visible slides for a presentation. */
  from: number;
  to: number;
}

export interface PdfMarginsMm {
  /** Millimeters on the printed page; 5–50 each. */
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PdfExportOptions {
  /** Word pages / visible presentation slides; spreadsheets select by sheet. */
  pageRange?: PdfPageRange;
  /** Spreadsheet sheets only, by sheetId; workbook order is preserved. */
  sheetIds?: string[];
  /** Word/spreadsheet override of the declared or default page orientation;
   *  presentations have fixed slide geometry and reject this. */
  orientation?: 'portrait' | 'landscape';
  /** Word/spreadsheet override of the page margins; presentations reject it. */
  margins?: PdfMarginsMm;
}

export const mmToPt = (mm: number): number => (mm * 72) / 25.4;

/** Canonical serialization for content-addressed publication ids: fixed key
 *  order, undefined keys omitted, so equal options always hash equal. */
export function canonicalPdfOptions(options: PdfExportOptions | undefined): string {
  if (!options) return '';
  const parts: string[] = [];
  if (options.pageRange !== undefined)
    parts.push(`pageRange:${options.pageRange.from}-${options.pageRange.to}`);
  if (options.sheetIds !== undefined) parts.push(`sheetIds:${options.sheetIds.join(',')}`);
  if (options.orientation !== undefined) parts.push(`orientation:${options.orientation}`);
  if (options.margins !== undefined)
    parts.push(
      `margins:${options.margins.top},${options.margins.right},${options.margins.bottom},${options.margins.left}`
    );
  return parts.join(';');
}
