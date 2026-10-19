import FormulaParser from 'fast-formula-parser';

interface InputCell {
  cell: string;
  row: number;
  column: number;
  value: string;
  rawValue: string;
  type: string;
  formula: string;
}
export interface CalculatedCell {
  value: string;
  rawValue: string;
  type: 'n' | 'str' | 'b';
}
type Scalar = number | string | boolean | null;

// Deterministic, bounded functions only. External/named references, volatile
// functions and array results remain deferred; cached file values are not proof
// of a calculation. This adapter lives with the Office plugin, never in the UI.
const functions = new Set([
  'SUM',
  'AVERAGE',
  'MIN',
  'MAX',
  'COUNT',
  'COUNTA',
  'IF',
  'IFS',
  'IFERROR',
  'AND',
  'OR',
  'NOT',
  'TRUE',
  'FALSE',
  'ABS',
  'ROUND',
  'ROUNDUP',
  'ROUNDDOWN',
  'INT',
  'MOD',
  'POWER',
  'SQRT',
  'SUMIF',
  'COUNTIF'
]);

export function calculateSheetCells(source: InputCell[], requested: string[]) {
  const cells = new Map(source.map((cell) => [`${cell.row}:${cell.column}`, cell]));
  const byAddress = new Map(source.map((cell) => [cell.cell, cell]));
  const calculated = new Map<string, CalculatedCell>();
  const active = new Set<string>();
  const failed = new Set<string>();
  const parsers: FormulaParser[] = [];
  let references = 100_000;
  let unavailableReads = 0;
  const unavailable = (): never => {
    unavailableReads++;
    throw new Error('Calculation is deferred.');
  };
  const scalar = (value: CalculatedCell): Scalar =>
    value.type === 'n'
      ? Number(value.rawValue)
      : value.type === 'b'
        ? value.rawValue === '1'
        : value.value;
  const evaluate = (row: number, column: number): Scalar => {
    if (--references < 0 || row < 1 || row > 1048576 || column < 1 || column > 16384)
      return unavailable();
    const cell = cells.get(`${row}:${column}`);
    if (!cell) return '';
    if (!cell.formula) {
      if (cell.type === 'n') {
        if (cell.rawValue === '') return '';
        const number = Number(cell.rawValue);
        return Number.isFinite(number) ? number : unavailable();
      }
      if (cell.type === 'b') return cell.rawValue === '1';
      if (['s', 'str', 'inlineStr'].includes(cell.type)) return cell.value;
      return unavailable();
    }
    const known = calculated.get(cell.cell);
    if (known) return scalar(known);
    if (active.has(cell.cell) || failed.has(cell.cell) || active.size >= 16) return unavailable();
    const formula = cell.formula.replace(/^=/, '');
    const syntax = formula.replace(/"(?:[^"]|"")*"/g, '""');
    if (
      formula.length > 256 ||
      ['!', '[', ']', '{', '}'].some((symbol) => syntax.includes(symbol)) ||
      [...syntax.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g)].some(
        (match) => !functions.has(match[1]!.toUpperCase())
      )
    )
      return unavailable();
    const depth = active.size;
    active.add(cell.cell);
    try {
      // Nested dependencies use a separate parser; parser state is mutable.
      const parser = (parsers[depth] ??= new FormulaParser({
        onVariable: unavailable,
        onCell: ({ row, col }) => evaluate(row, col),
        onRange: ({ from, to }) => {
          const count = (to.row - from.row + 1) * (to.col - from.col + 1);
          if (count < 1 || count > 5000 || count > references) return unavailable();
          const values: Scalar[][] = [];
          for (let row = from.row; row <= to.row; row++) {
            const line: Scalar[] = [];
            for (let col = from.col; col <= to.col; col++) line.push(evaluate(row, col));
            values.push(line);
          }
          return values;
        }
      }));
      const beforeReads = unavailableReads;
      const result = parser.parse(formula, { row, col: column, sheet: 'current' });
      if (unavailableReads !== beforeReads) return unavailable();
      let output: CalculatedCell;
      if (typeof result === 'number' && Number.isFinite(result)) {
        const value = String(Number(result.toPrecision(15)));
        output = { value, rawValue: value, type: 'n' };
      } else if (typeof result === 'string' && result.length <= 8192) {
        output = { value: result, rawValue: result, type: 'str' };
      } else if (typeof result === 'boolean') {
        output = { value: result ? 'TRUE' : 'FALSE', rawValue: result ? '1' : '0', type: 'b' };
      } else return unavailable();
      calculated.set(cell.cell, output);
      return scalar(output);
    } catch {
      failed.add(cell.cell);
      return unavailable();
    } finally {
      active.delete(cell.cell);
    }
  };
  for (const address of requested) {
    const cell = byAddress.get(address);
    if (!cell?.formula) continue;
    try {
      evaluate(cell.row, cell.column);
    } catch {
      /* Remains explicitly deferred. */
    }
  }
  return calculated;
}

export function displaySheetValue(
  format: string | number | undefined,
  value: string,
  date1904 = false
) {
  if (format === undefined || format === 'General' || value.trim() === '') return value;
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  try {
    return FormulaParser.SSF.format(format, number, { date1904 });
  } catch {
    return value;
  }
}
