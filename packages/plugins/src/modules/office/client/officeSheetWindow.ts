import type { XlsxSheet } from '@keeco/shared/api/types/office';

export function sheetCellPosition(address: string): { row: number; column: number } | undefined {
  const parts = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(address.trim().toUpperCase());
  if (!parts?.[1]) return;
  const row = Number(parts[2]);
  const column = [...parts[1]].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0);
  if (row > 1048576 || column > 16384) return;
  return { row, column };
}

export function sheetWindowCovers(
  sheet: XlsxSheet,
  partial: boolean,
  row: number,
  column: number,
  rows = 1,
  columns = 1
): boolean {
  const window = sheet.window;
  // Compatibility for older complete inspect views. Explicit partial views
  // with no window are catalogue entries, never an empty editable worksheet.
  if (!window) return !partial && row + rows - 1 <= 500 && column + columns - 1 <= 40;
  return (
    row >= window.rowStart &&
    column >= window.columnStart &&
    row + rows <= window.rowStart + window.rowCount &&
    column + columns <= window.columnStart + window.columnCount
  );
}
