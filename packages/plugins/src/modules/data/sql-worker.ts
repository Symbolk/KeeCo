// Query-only disposable analysis database. Never receives a business database path.
import { DatabaseSync, constants } from 'node:sqlite';
import { decimalCents, formatCents } from './csv.js';

interface SqlRequest {
  sql: string;
  params: (string | number | null)[];
  limit: number;
  tables: { name: string; columns: string[]; rows: Record<string, string>[]; locators: string[] }[];
}
process.once('message', (message) => {
  const request = message as SqlRequest;
  const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
  const db = new DatabaseSync(':memory:', { allowExtension: false });
  try {
    const tables = new Set(request.tables.map((table) => table.name));
    for (const table of request.tables) {
      if (table.columns.some((c) => ['_source_record', '_source_locator'].includes(c)))
        throw new Error('data_reserved_column');
      db.exec(
        `CREATE TABLE ${quote(table.name)} ("_source_record" INTEGER,"_source_locator" TEXT,${table.columns.map((column) => `${quote(column)} TEXT`).join(',')})`
      );
      const insert = db.prepare(
        `INSERT INTO ${quote(table.name)} VALUES(${new Array(table.columns.length + 2).fill('?').join(',')})`
      );
      db.exec('BEGIN');
      for (const [index, row] of table.rows.entries())
        insert.run(
          index + 2,
          table.locators[index]!,
          ...table.columns.map((column) => row[column]!)
        );
      db.exec('COMMIT');
    }
    db.aggregate('decimal_sum', {
      start: 0n,
      step: (sum: bigint, value) => sum + decimalCents(String(value)),
      result: formatCents
    });
    db.function('decimal_compare', (left, right) => {
      const a = decimalCents(String(left)),
        b = decimalCents(String(right));
      return a < b ? -1 : a > b ? 1 : 0;
    });
    db.exec('PRAGMA query_only=ON');
    const functions = new Set([
      'json_extract',
      'json_type',
      'json_array_length',
      'json_valid',
      'count',
      'min',
      'max',
      'coalesce',
      'ifnull',
      'nullif',
      'lower',
      'upper',
      'length',
      'substr',
      'substring',
      'trim',
      'ltrim',
      'rtrim',
      'like',
      'glob',
      'instr',
      'replace',
      'decimal_sum',
      'decimal_compare'
    ]);
    db.setAuthorizer((action, arg1, arg2, database) => {
      if (action === constants.SQLITE_SELECT) return constants.SQLITE_OK;
      // SQLite reports COUNT(*)'s table-only read with an empty column and null
      // database. The connection has only the explicitly created source tables;
      // ATTACH/DDL/PRAGMA are still denied by this authorizer.
      if (
        action === constants.SQLITE_READ &&
        (database === 'main' || (database === null && arg2 === '')) &&
        tables.has(arg1 ?? '')
      )
        return constants.SQLITE_OK;
      if (action === constants.SQLITE_FUNCTION && functions.has((arg2 ?? '').toLowerCase()))
        return constants.SQLITE_OK;
      return constants.SQLITE_DENY;
    });
    // Wrapping makes trailing statements invalid instead of silently preparing only the first one.
    const statement = db.prepare(`SELECT * FROM (${request.sql}) LIMIT ${request.limit + 1}`);
    statement.setReadBigInts(true);
    const columns = statement.columns().map((column) => column.name);
    if (new Set(columns).size !== columns.length)
      throw new Error('data_sql_duplicate_output_columns');
    const rows = statement
      .all(...request.params)
      .map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => [
            key,
            typeof value === 'bigint' ? value.toString() : value
          ])
        )
      );
    const result = {
      columns,
      rows: rows.slice(0, request.limit),
      truncated: rows.length > request.limit
    };
    if (Buffer.byteLength(JSON.stringify(result)) > 1024 * 1024)
      throw new Error('data_sql_result_limit');
    process.send!({ result });
  } catch (error) {
    process.send!({ error: error instanceof Error ? error.message : 'data_sql_failed' });
  } finally {
    db.close();
    process.disconnect();
  }
});
