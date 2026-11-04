import type { StatementSync } from 'node:sqlite';

/** Worker-owned SQL compilation. Every execution still binds and reads afresh. */
export class SqliteStatements {
  private readonly entries = new Map<string, { statement: StatementSync; bytes: number }>();
  private bytes = 0;
  constructor(
    private readonly compile: (sql: string) => StatementSync,
    readonly capacity = 128,
    readonly maxBytes = 256 * 1024
  ) {
    if (
      !Number.isSafeInteger(capacity) ||
      capacity < 1 ||
      !Number.isSafeInteger(maxBytes) ||
      maxBytes < 1
    )
      throw new Error('sqlite_statement_cache_capacity_invalid');
  }

  prepare(sql: string): StatementSync {
    // Schema/PRAGMA changes and writes start a fresh compilation interval.
    // Unclassified SQL is always executed normally, never treated as read-only.
    if (!/^\s*SELECT\b/i.test(sql)) {
      this.clear();
      return this.compile(sql);
    }
    const previous = this.entries.get(sql);
    if (previous) {
      this.entries.delete(sql);
      this.entries.set(sql, previous);
      return previous.statement;
    }
    const statement = this.compile(sql);
    const bytes = Buffer.byteLength(sql);
    if (bytes > this.maxBytes) return statement;
    this.entries.set(sql, { statement, bytes });
    this.bytes += bytes;
    while (this.entries.size > this.capacity || this.bytes > this.maxBytes) {
      const oldest = this.entries.entries().next().value!;
      this.entries.delete(oldest[0]);
      this.bytes -= oldest[1].bytes;
    }
    return statement;
  }

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
  }
}
