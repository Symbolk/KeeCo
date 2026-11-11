import type { SqliteDatabase } from '@keeco/storage/local';
import type { MetricDefinition } from '../ops-service-monitor.js';
import type { DatabaseMonitor } from './database-monitor.js';

export class SqliteDatabaseMonitor implements DatabaseMonitor {
  readonly id = 'sqlite';
  readonly containerServices: string[] = [];
  readonly metrics: MetricDefinition[] = [
    { key: 'dbsize', title: '数据库页大小', unit: 'MB', group: 'main' },
    { key: 'freepages', title: '可复用页', unit: 'count', group: 'more' }
  ];
  constructor(private readonly database: SqliteDatabase) {}
  async metadata() {
    const row = (await this.database.query('SELECT sqlite_version() AS version')).rows[0];
    return { version: String(row!.version), startedAt: null };
  }
  async reachable() {
    return this.database.query('SELECT 1').then(
      () => true,
      () => false
    );
  }
  async sample() {
    const row = (
      await this.database.query(`SELECT page_count, page_size, freelist_count
      FROM pragma_page_count(), pragma_page_size(), pragma_freelist_count()`)
    ).rows[0]!;
    return {
      dbsize: (Number(row.page_count) * Number(row.page_size)) / 1048576,
      freepages: Number(row.freelist_count)
    };
  }
}
