import type { OfficeCommand, XlsxCellFormat } from '../api/office';
import { sheetCellPosition } from './officeSheetWindow';

export function sheetColumnName(column: number): string {
  let name = '';
  for (let value = column; value > 0; value = Math.floor((value - 1) / 26))
    name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  return name;
}

/** Built-in number format ids the style toolbar offers by code. Ids 3/4 are
 * how Excel stores the two grouping codes, so a workbook saved with 千位分隔
 * displays grouped here exactly like a toolbar-applied one. */
export const SHEET_NUMBER_FORMAT_CODES: Record<number, string> = {
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%'
};

/** Render a stored cell value the way its number format displays it. The
 * stored value is never touched — editing always offers the raw value, so
 * 0.25 displays 25.00% under '0.00%' while keeping 0.25 underneath. Codes we
 * do not model (custom currency, scientific…) fall back to the raw value
 * rather than inventing a rendering. */
export function formatSheetValue(value: string, format?: XlsxCellFormat): string {
  const code = format?.numberFormat ?? SHEET_NUMBER_FORMAT_CODES[format?.numberFormatId ?? 0];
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
      return Math.round(numeric).toLocaleString();
    case '#,##0.00':
      return numeric.toLocaleString(undefined, {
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

function parseSheetRange(value: string, maxCells?: number) {
  const parts = value.trim().toUpperCase().split(':');
  if (parts.length > 2) return;
  const start = sheetCellPosition(parts[0] ?? '');
  const end = sheetCellPosition(parts[1] ?? parts[0] ?? '');
  if (!start || !end) return;
  const left = Math.min(start.column, end.column),
    right = Math.max(start.column, end.column);
  const top = Math.min(start.row, end.row),
    bottom = Math.max(start.row, end.row);
  if (maxCells && (right - left + 1) * (bottom - top + 1) > maxCells) return;
  return {
    left,
    right,
    top,
    bottom,
    address: `${sheetColumnName(left)}${top}:${sheetColumnName(right)}${bottom}`
  };
}

/** Commands stay bounded, while references can be read in 50×20 windows. */
export function sheetRange(value: string) {
  return parseSheetRange(value, 5000);
}

export function sheetReferenceRange(value: string) {
  return parseSheetRange(value);
}

/** Excel/WPS clipboard TSV supports quoted tabs, newlines and doubled quotes. */
export function parseSheetClipboard(text: string): string[][] {
  if (text.length > 1_000_000) throw new Error('粘贴内容过大，请分成较小区域。');
  const rows: string[][] = [[]];
  let field = '',
    quoted = false;
  const source = text.replace(/\r\n?/g, '\n');
  for (let index = 0; index < source.length; index++) {
    const char = source[index]!;
    if (char === '"' && (quoted || field === '')) {
      if (quoted && source[index + 1] === '"') {
        field += '"';
        index++;
      } else quoted = !quoted;
    } else if (!quoted && (char === '\t' || char === '\n')) {
      rows.at(-1)!.push(field);
      field = '';
      if (char === '\n') rows.push([]);
    } else field += char;
  }
  if (quoted) throw new Error('粘贴内容的引号没有闭合。');
  rows.at(-1)!.push(field);
  if (source.endsWith('\n') && rows.at(-1)?.length === 1 && rows.at(-1)?.[0] === '') rows.pop();
  const columns = Math.max(1, ...rows.map((row) => row.length));
  if (rows.length * columns > 5000) throw new Error('一次最多粘贴 5000 个单元格。');
  return rows.map((row) => Array.from({ length: columns }, (_, index) => row[index] ?? ''));
}

export function sheetPaste(
  sheetId: string,
  origin: string,
  text: string
): { command: OfficeCommand; values: Record<string, string>; range: string } {
  const start = sheetCellPosition(origin);
  if (!start) throw new Error('请选择有效的起始单元格。');
  const rows = parseSheetClipboard(text);
  const endRow = start.row + rows.length - 1,
    endColumn = start.column + rows[0]!.length - 1;
  if (endRow > 1048576 || endColumn > 16384) throw new Error('粘贴区域超出工作表边界。');
  const range = `${sheetColumnName(start.column)}${start.row}:${sheetColumnName(endColumn)}${endRow}`;
  const values: Record<string, string> = {};
  const data = rows.map((row, rowIndex) =>
    row.map((value, columnIndex) => {
      if ([...value].length > 32767) throw new Error('单元格文字超过 32767 字符。');
      values[
        `cell:${sheetId}:${sheetColumnName(start.column + columnIndex)}${start.row + rowIndex}`
      ] = value;
      // Preserve identifiers, leading zeros and precision beyond 15 digits.
      return /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && value.replace(/[-.]/g, '').length <= 15
        ? Number(value)
        : value;
    })
  );
  return {
    command: { type: 'setRangeValues', sheetId, range, values: data, parseFormulas: true },
    values,
    range
  };
}
