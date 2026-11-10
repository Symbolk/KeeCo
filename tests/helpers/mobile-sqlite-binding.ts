import { DatabaseSync } from 'node:sqlite';

import type {
  MobileSqliteBinding,
  MobileSqliteOutcome,
  MobileSqliteRow,
  MobileSqliteValue
} from '../../apps/mobile/host/sqlite-binding.js';

/**
 * TEST ADAPTER for the mobile SQLite binding (A05).
 *
 * Not a product host: it implements the same synchronous binding contract a
 * native shell adapter will (one prepared statement per call, `columns()`
 * decides read vs write, idempotent `close`, exclusive ownership) over
 * `node:sqlite`, so the portable bridge and everything built on it can be
 * exercised on a desktop test run.
 */

const MAX_SAFE = 9007199254740991n;

export class NodeSqliteBinding implements MobileSqliteBinding {
  readonly path: string;
  readonly exclusive = true;
  private closed = false;

  constructor(
    path: string,
    private readonly database: DatabaseSync
  ) {
    this.path = path;
  }

  execute(sql: string, params: readonly MobileSqliteValue[]): MobileSqliteOutcome {
    if (this.closed) throw new Error('database is not open');
    const prepared = this.database.prepare(sql);
    if (prepared.columns().length > 0) {
      prepared.setReadBigInts(true);
      const rows: MobileSqliteRow[] = [];
      for (const row of prepared.iterate(...params)) {
        const record = row as Record<string, unknown>;
        for (const key of Object.keys(record)) {
          const value = record[key];
          if (typeof value !== 'bigint') continue;
          if (value > MAX_SAFE || value < -MAX_SAFE) {
            // Port R22: the binding fails closed instead of rounding.
            const error = new Error('sqlite_integer_out_of_range') as Error & { code?: string };
            error.code = 'sqlite_integer_out_of_range';
            throw error;
          }
          record[key] = Number(value);
        }
        rows.push(record as MobileSqliteRow);
      }
      return { read: true, rows, changes: 0 };
    }
    const result = prepared.run(...params);
    return { read: false, rows: [], changes: Number(result.changes) };
  }

  executeScript(sql: string): void {
    if (this.closed) throw new Error('database is not open');
    this.database.exec(sql);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.database.close();
  }
}
