/** Bounded RFC4180 records; quotes, CRLF and embedded newlines are preserved. */
export function parseTable(text: string): { columns: string[]; rows: Record<string, string>[] } {
  if (Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error('data_table_limit');
  const records: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else cell += char;
    } else if (char === '"' && !cell && !closed) quoted = true;
    else if (char === ',' || char === '\n' || char === '\r') {
      row.push(cell);
      cell = '';
      closed = false;
      if (char !== ',') {
        records.push(row);
        row = [];
        if (char === '\r' && text[i + 1] === '\n') i++;
      }
    } else {
      if (closed || char === '"') throw new Error('data_csv_invalid');
      cell += char;
    }
    if (records.length > 20001 || row.length > 200) throw new Error('data_table_limit');
  }
  if (quoted) throw new Error('data_csv_invalid');
  if (cell || closed || row.length) {
    row.push(cell);
    records.push(row);
  }
  const columns = records.shift() ?? [];
  if (
    !columns.length ||
    columns.length > 200 ||
    columns.some((c) => !c || ['__proto__', 'constructor', 'prototype'].includes(c)) ||
    new Set(columns).size !== columns.length
  )
    throw new Error('data_columns_invalid');
  return {
    columns,
    rows: records.map((values) => {
      if (values.length !== columns.length) throw new Error('data_row_width');
      return Object.fromEntries(columns.map((column, index) => [column, values[index]!]));
    })
  };
}
export function decimalCents(value: string): bigint {
  if (!/^-?\d{1,18}(?:\.\d{1,2})?$/.test(value)) throw new Error('data_amount_invalid');
  const negative = value.startsWith('-'),
    [whole, fractional = ''] = value.replace(/^-/, '').split('.');
  return (BigInt(whole!) * 100n + BigInt(fractional.padEnd(2, '0'))) * (negative ? -1n : 1n);
}
export function formatCents(value: bigint): string {
  const magnitude = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${magnitude / 100n}.${String(magnitude % 100n).padStart(2, '0')}`;
}
