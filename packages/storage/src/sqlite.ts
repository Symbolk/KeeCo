import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { mkdir, realpath, open, rm } from 'node:fs/promises';
import { dirname, basename, resolve } from 'node:path';

export type SqliteValue = string | number | null | Uint8Array;
export interface SqliteStatement {
  sql: string;
  params?: SqliteValue[];
  expectRows?: number;
  script?: boolean;
}
export interface SqliteResult {
  rows: Record<string, SqliteValue>[];
  changes: number;
}

/** Desktop-lite authority: one OS-locked owner, bounded IPC, real transactions.
 * Mobile implementations implement domain ports, not this Node transport. */
export class SqliteDatabase {
  private sequence = 0;
  private closed = false;
  private closing: Promise<void> | undefined;
  private closeRequested: Promise<void> | undefined;
  private readonly closeBarriers = new Set<() => Promise<void>>();
  private coordinationCount = 0;
  private readonly pending = new Map<
    number,
    {
      resolve(value: SqliteResult[]): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly locks = new Map<string, Promise<unknown>>();
  private constructor(
    private readonly worker: Worker,
    readonly path: string
  ) {}

  static async open(filename: string): Promise<SqliteDatabase> {
    const full = resolve(filename);
    await mkdir(dirname(full), { recursive: true, mode: 0o700 });
    const path = await realpath(full).catch(() =>
      realpath(dirname(full)).then((dir) => resolve(dir, basename(full)))
    );
    const worker = new Worker(new URL('./sqlite-worker.js', import.meta.url), {
      workerData: { path },
      resourceLimits: { maxOldGenerationSizeMb: 128 },
      execArgv: process.execArgv.filter((argument) => !argument.startsWith('--input-type'))
    });
    const database = new SqliteDatabase(worker, path);
    let readyTimer: ReturnType<typeof setTimeout>;
    const ready = new Promise<void>((resolveReady, reject) => {
      readyTimer = setTimeout(() => reject(new Error('sqlite_open_deadline')), 15_000);
      worker.once('message', (message) =>
        message.ready ? resolveReady() : reject(new Error(message.error))
      );
      worker.once('error', reject);
      worker.once('exit', (code) =>
        reject(new Error(`SQLite worker exited before ready: ${code}`))
      );
    });
    worker.on('message', (message) => {
      if (message.id === undefined) return;
      const waiting = database.pending.get(message.id);
      if (!waiting) return;
      clearTimeout(waiting.timer);
      database.pending.delete(message.id);
      if (message.error) waiting.reject(new Error(message.error));
      else waiting.resolve(message.result);
    });
    worker.on('error', (error) => database.fail(error));
    worker.on('exit', () => database.fail(new Error('sqlite_owner_closed')));
    try {
      await ready;
      return database;
    } catch (error) {
      await worker.terminate();
      throw error;
    } finally {
      clearTimeout(readyTimer!);
    }
  }

  private fail(error: Error) {
    this.closed = true;
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }

  private send(
    statements: SqliteStatement[],
    transaction = false,
    close = false,
    backupPath?: string
  ): Promise<SqliteResult[]> {
    if (this.closed || (this.closing && !close))
      return Promise.reject(new Error('sqlite_owner_closed'));
    if (this.pending.size >= 128) return Promise.reject(new Error('sqlite_queue_full'));
    if (statements.length > 1000 || Buffer.byteLength(JSON.stringify(statements)) > 2 * 1024 * 1024)
      return Promise.reject(new Error('sqlite_request_limit'));
    const id = ++this.sequence;
    return new Promise((resolveRequest, reject) => {
      const timer = setTimeout(() => {
        this.fail(new Error('sqlite_request_deadline'));
        void this.worker.terminate();
      }, 15_000);
      this.pending.set(id, { resolve: resolveRequest, reject, timer });
      this.worker.postMessage({ id, statements, transaction, close, backupPath });
    });
  }
  async query(sql: string, params: SqliteValue[] = []): Promise<SqliteResult> {
    return (await this.send([{ sql, params }]))[0]!;
  }
  /** No async callback transactions: commands cannot interleave at await points. */
  transaction(statements: SqliteStatement[]): Promise<SqliteResult[]> {
    return this.send(statements, true);
  }

  /** A consistent online backup; an existing destination is never overwritten. */
  async backup(filename: string): Promise<void> {
    const target = resolve(filename);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    const file = await open(target, 'wx', 0o600);
    await file.close();
    try {
      await this.send([], false, false, target);
    } catch (error) {
      await rm(target, { force: true });
      throw error;
    }
  }

  async migrate(domain: string, version: number, statements: SqliteStatement[]): Promise<void> {
    await this.coordinate(`schema:${domain}`, async () => {
      const previous = Number(
        (await this.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [domain]))
          .rows[0]?.['version'] ?? 0
      );
      const checksum = createHash('sha256').update(JSON.stringify(statements)).digest('hex');
      const recorded = (
        await this.query(
          'SELECT checksum FROM keeco_domain_migrations WHERE domain=? AND version=?',
          [domain, version]
        )
      ).rows[0];
      if (previous === version && (!recorded || recorded['checksum'] !== checksum))
        throw new Error('sqlite_migration_checksum_mismatch');
      if (previous > version) throw new Error('sqlite_domain_schema_newer_than_runtime');
      if (previous === version) return;
      if (version !== previous + 1) throw new Error('sqlite_domain_migration_gap');
      // Keep a recoverable pre-migration snapshot beside the authority database.
      const backupDirectory = await import('node:fs/promises').then((mod) =>
        mod.mkdtemp(this.path + '.migration-')
      );
      await this.backup(resolve(backupDirectory, 'before.sqlite'));
      await this.transaction([
        ...statements,
        {
          sql: 'INSERT INTO keeco_domain_migrations(domain,version,checksum) VALUES(?,?,?)',
          params: [domain, version, checksum]
        },
        {
          sql: 'INSERT INTO keeco_schema_versions(domain,version) VALUES (?,?) ON CONFLICT(domain) DO UPDATE SET version=excluded.version',
          params: [domain, version]
        }
      ]);
    });
  }

  /** All adapters sharing this owner also share the same logical resource locks. */
  async coordinate<T>(key: string, work: () => Promise<T>): Promise<T> {
    if (this.closed || this.closing) throw new Error('sqlite_owner_closed');
    if (this.coordinationCount >= 128) throw new Error('sqlite_queue_full');
    this.coordinationCount++;
    const previous = this.locks.get(key) ?? Promise.resolve();
    const pending = previous
      .catch(() => {})
      .then(() => {
        if (this.closed || this.closing) throw new Error('sqlite_owner_closed');
        return work();
      });
    this.locks.set(key, pending);
    try {
      return await pending;
    } finally {
      this.coordinationCount--;
      if (this.locks.get(key) === pending) this.locks.delete(key);
    }
  }
  beforeClose(drain: () => Promise<void>): () => void {
    if (this.closed || this.closeRequested) throw new Error('sqlite_owner_closed');
    this.closeBarriers.add(drain);
    return () => {
      this.closeBarriers.delete(drain);
    };
  }
  async close(): Promise<void> {
    if (this.closed) return;
    return (this.closeRequested ??= (async () => {
      const results = await Promise.allSettled([...this.closeBarriers].map((drain) => drain()));
      const failed = results.filter((result) => result.status === 'rejected');
      if (failed.length)
        throw new AggregateError(
          failed.map((result) => result.reason),
          'sqlite_dependents_not_drained'
        );
        this.closing = this.send([], false, true).then(() => {});
      try {
        await this.closing;
      } finally {
        this.closed = true;
        await this.worker.terminate();
      }
    })().catch((error) => {
      this.closeRequested = undefined;
      throw error;
    }));
  }
}
