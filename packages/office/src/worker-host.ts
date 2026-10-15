import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { KernelComputeError } from './errors.js';
import type { OfficeFormat } from './formats.js';

/**
 * Bounded compute host (P14-5b). Pure first-party kernel computation runs on
 * worker threads for load control and interruption — never as a tenant
 * security boundary, and never executing plugin code.
 *
 * Budgets: at most `maxWorkers` (4) concurrent computations, a bounded
 * waiting queue, a per-compute timeout (60s) and a service window (75s). The
 * queued wait counts toward the caller's deadline. On timeout or abort the
 * worker is terminated and its exit is awaited before the job rejects — a
 * cancelled job can neither resolve nor commit late results.
 *
 * Lifecycle: idle workers are kept in a small pool and reused; dispose stops
 * admission, rejects everything queued with a terminal error, terminates all
 * workers and waits for their actual exit events. Repeated dispose calls
 * share the same drain promise.
 */

export interface ComputeHostOptions {
  maxWorkers?: number;
  queueLimit?: number;
  computeTimeoutMs?: number;
  serviceWindowMs?: number;
}

export interface ComputeJob {
  operation:
    | 'inspect'
    | 'apply'
    | 'inverse'
    | 'compose'
    | 'export'
    | 'export-pdf'
    | 'create'
    | 'render'
    | 'render-pages'
    | 'capabilities'
    | 'validate-image'
    | '__spin';
  content?: Uint8Array;
  inverseBefore?: Uint8Array;
  inverseAfter?: Uint8Array;
  format?: OfficeFormat;
  sourceOffset?: number;
  sourceSearch?: string;
  wordSearch?: string;
  wordTarget?: string;
  sheetSearch?: string;
  sheetTarget?: string;
  sheetCatalogOnly?: boolean;
  pdfTarget?: string;
  /** D-05 PDF export options (page range / sheets / orientation / margins),
   *  JSON-encoded like the other structured job controls. */
  pdfOptions?: string;
  commands?: string;
  plan?: string;
  title?: string;
  theme?: string;
  target?: string;
  /** Raw image bytes keyed by asset id; base64 encoding is internal to the
   *  worker wire message (see execute), never part of this contract. */
  assets?: Record<string, Uint8Array>;
  spinMs?: number;
}

export interface ComputeResult {
  document: Uint8Array | null;
  metadata: unknown;
}

interface ActiveJob {
  id: string;
  worker: Worker;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  onAbort: () => void;
  signal?: AbortSignal | undefined;
}

interface WorkerEntry {
  worker: Worker;
  exited: Promise<void>;
  terminated: boolean;
}

const WORKER_SOURCE_PREFIX = `
const { parentPort } = require('node:worker_threads');
const { createHash } = require('node:crypto');
const { inflateRawSync } = require('node:zlib');
`;

const WORKER_SOURCE_SUFFIX = `
let formats;
let images;
const MAX_PART_BYTES = 64 * 1024 * 1024;
const baseHost = {
  sha256(data) { return createHash('sha256').update(data).digest('hex'); },
  inflate(data, method) {
    if (method !== 8) throw new Error('Unsupported zip compression method ' + method + '.');
    return new Uint8Array(inflateRawSync(data, { maxOutputLength: MAX_PART_BYTES }));
  }
};
function withAssets(host, assets) {
  return { ...host, asset(id) {
    const bytes = assets[id];
    if (!bytes) throw new Error('office: asset ' + id + ' is not authorized for this invocation');
    return bytes;
  } };
}
async function run(job) {
  if (job.operation === '__spin') {
    const until = Date.now() + Number(job.spinMs || 60000);
    while (Date.now() < until) { /* intentional spin for interruption tests */ }
    return { document: job.content ?? null, metadata: { spun: true } };
  }
  if (job.operation === 'validate-image') {
    const verdict = images.validateImage(job.content);
    return { document: job.content ?? null, metadata: verdict };
  }
  const format = job.format ?? 'pptx';
  const engine = formats.engineForFormat(format);
  const source = formats.isSourceFormat(format);
  const word = format === 'docx';
  const sheet = format === 'xlsx';
  if (job.operation === 'capabilities') {
    return { document: null, metadata: engine.capabilities() };
  }
  if (job.operation === 'create') {
    const created = await engine.create(job.title ?? '演示文稿', job.theme ?? '');
    return { document: created.document, metadata: created.metadata };
  }
  const content = job.content;
  if (job.operation === 'inverse') {
    if (!['docx','xlsx','pptx'].includes(format)) throw new Error('Inverse requires an OOXML package');
    const prepare = value => sheet ? engine.withoutFormulaCaches(value) : value;
    let reversed = formats.reverseOoxml(prepare(job.inverseBefore),prepare(job.inverseAfter),prepare(content));
    if(sheet) reversed=engine.recalculate(reversed);
    const result=await (sheet || word ? engine.inspect(reversed) : engine.inspect(reversed,baseHost));
    return {document:reversed,metadata:result.metadata};
  }
  if (job.operation === 'inspect') {
    const result = await (format === 'pdf'
      ? engine.inspect(content, job.pdfTarget ? JSON.parse(job.pdfTarget) : undefined)
      : sheet && job.sheetSearch
      ? engine.search(content, job.sheetSearch, job.sheetTarget ? JSON.parse(job.sheetTarget) : undefined)
      : sheet
      ? engine.inspect(content, job.sheetTarget ? JSON.parse(job.sheetTarget) : undefined, job.sheetCatalogOnly === true)
      : word && job.wordSearch
      ? engine.search(content, job.wordSearch, job.wordTarget ?? '')
      : source && job.sourceSearch
      ? engine.search(content, job.sourceSearch)
      : source && job.sourceOffset !== undefined
        ? engine.inspectWindow(content, job.sourceOffset)
        : engine.inspect(content, baseHost));
    return { document: result.document, metadata: result.metadata };
  }
  if (job.operation === 'export') {
    const result = await engine.export(content, baseHost);
    return { document: result.document, metadata: result.metadata };
  }
  if (job.operation === 'export-pdf') {
    if (!(word || sheet || format === 'pptx'))
      throw new Error('PDF export requires a Word, Excel or PowerPoint document');
    const result = await engine.renderPdf(content, job.pdfOptions ? JSON.parse(job.pdfOptions) : undefined);
    return { document: result.document, metadata: result.metadata };
  }
  if (job.operation === 'render') {
    return { document: content, metadata: await engine.render(content, job.target ?? '', baseHost) };
  }
  if (job.operation === 'render-pages') {
    if (format !== 'pdf') throw new Error('Page image rendering requires PDF');
    return { document: null, metadata: await engine.renderPages(content, JSON.parse(job.target ?? '{}')) };
  }
  const assets = Object.fromEntries(
    Object.entries(job.assets ?? {}).map(([id, base64]) => [id, Buffer.from(base64, 'base64')])
  );
  const host = withAssets(baseHost, assets);
  if (job.operation === 'apply') {
    const result = await (source
      ? engine.apply(content, JSON.parse(job.commands ?? '[]'))
      : engine.apply(content, JSON.parse(job.commands ?? '[]'), host, new Map(Object.entries(assets))));
    return { document: result.document, metadata: result.metadata };
  }
  if (job.operation === 'compose') {
    const result = await engine.compose(content, JSON.parse(job.plan ?? '{}'), host);
    return { document: result.document, metadata: result.metadata };
  }
  throw new Error('office: unknown compute operation ' + job.operation);
}
parentPort.on('message', async (job) => {
  if (!job || typeof job.id !== 'string') return;
  try {
    if (!formats) formats = await import(FORMATS_URL_JSON);
    if (!images) images = await import(IMAGES_URL_JSON);
    const result = await run(job);
    parentPort.postMessage({ id: job.id, ok: true, result });
  } catch (error) {
    parentPort.postMessage({
      id: job.id,
      ok: false,
      code: typeof error?.code === 'string' ? error.code : 'compute_failed',
      message: String(error?.message ?? error)
    });
  }
});
`;

/** Resolves the built first-party formats/images modules (the formats module
 *  imports the office kernel) the worker imports. Both src (tests) and dist
 *  (runtime) resolve two levels up. */
function builtModuleUrls(): { formatsUrl: URL; imagesUrl: URL } {
  const here = fileURLToPath(import.meta.url);
  const formatsUrl = new URL('../../office/dist/formats.js', `file://${here}`);
  const imagesUrl = new URL('../../office/dist/images.js', `file://${here}`);
  return { formatsUrl, imagesUrl };
}

function clampOption(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (value === undefined || Number.isNaN(value)) return fallback;
  return Math.min(Math.max(Math.floor(value), min), max);
}

export class ComputeHost {
  private readonly maxWorkers: number;
  private readonly queueLimit: number;
  private readonly computeTimeoutMs: number;
  private readonly serviceWindowMs: number;
  private readonly formatsUrlJson: string;
  private readonly imagesUrlJson: string;
  private readonly idle: WorkerEntry[] = [];
  private readonly live = new Set<WorkerEntry>();
  private readonly active = new Map<string, ActiveJob>();
  private readonly queue: Array<{
    run: () => void;
    reject: (error: Error) => void;
    abort: () => void;
  }> = [];
  private disposed = false;
  private drainPromise: Promise<void> | null = null;
  private sequence = 0;

  constructor(options: ComputeHostOptions = {}) {
    this.maxWorkers = clampOption(options.maxWorkers, 4, 1, 16);
    this.queueLimit = clampOption(options.queueLimit, 64, 1, 10_000);
    this.computeTimeoutMs = clampOption(options.computeTimeoutMs, 60_000, 100, 10 * 60_000);
    this.serviceWindowMs = clampOption(options.serviceWindowMs, 75_000, 200, 30 * 60_000);
    const { formatsUrl, imagesUrl } = builtModuleUrls();
    this.formatsUrlJson = JSON.stringify(formatsUrl.href);
    this.imagesUrlJson = JSON.stringify(imagesUrl.href);
  }

  /** Runs one pure kernel computation on a first-party worker thread. */
  run<T>(job: ComputeJob, signal?: AbortSignal): Promise<T> {
    if (this.disposed) return Promise.reject(new Error('office: compute host is disposed'));
    if (signal?.aborted)
      return Promise.reject(new Error('office: compute aborted before admission'));
    if (this.queue.length >= this.queueLimit)
      return Promise.reject(new Error('office: compute queue is full'));
    const startedAt = Date.now();
    const perCompute = this.computeTimeoutMs;
    const window = this.serviceWindowMs;
    return new Promise<T>((resolve, reject) => {
      const executeNow = (): void => {
        if (this.disposed) {
          reject(new Error('office: compute host is disposed'));
          return;
        }
        const remaining = Math.min(perCompute, startedAt + window - Date.now());
        if (remaining <= 0) {
          reject(new Error('office: compute deadline expired while queued'));
          return;
        }
        this.execute(
          job,
          remaining,
          startedAt + window,
          resolve as (value: unknown) => void,
          reject,
          signal
        );
      };
      const abortQueued = (): void => {
        const index = this.queue.findIndex((entry) => entry.run === executeNow);
        if (index >= 0) {
          this.queue.splice(index, 1);
          reject(new Error('office: compute aborted while queued'));
        }
      };
      if (this.active.size < this.maxWorkers) executeNow();
      else {
        // Bounded FIFO wait; the queued wait counts toward the deadline.
        this.queue.push({ run: executeNow, reject, abort: abortQueued });
        signal?.addEventListener('abort', abortQueued, { once: true });
      }
    });
  }

  /** Stops admission, fails queued/active jobs terminally, terminates all
   *  workers and waits for their exit. Idempotent; shares one drain. */
  dispose(): Promise<void> {
    if (this.drainPromise) return this.drainPromise;
    this.disposed = true;
    const queued = this.queue.splice(0);
    for (const entry of queued) entry.reject(new Error('office: compute host is disposed'));
    const exits: Promise<void>[] = [];
    for (const entry of this.live) {
      if (entry.terminated) continue;
      exits.push(this.terminateEntry(entry));
    }
    for (const job of this.active.values()) {
      job.reject(new Error('office: compute host is disposed'));
      clearTimeout(job.timer);
      job.signal?.removeEventListener('abort', job.onAbort);
    }
    this.active.clear();
    this.drainPromise = Promise.all(exits).then(() => undefined);
    return this.drainPromise;
  }

  private terminateEntry(entry: WorkerEntry): Promise<void> {
    if (entry.terminated) return entry.exited;
    entry.terminated = true;
    void entry.worker.terminate();
    return entry.exited;
  }

  private spawnWorker(): WorkerEntry {
    const source = `${WORKER_SOURCE_PREFIX}\nconst FORMATS_URL_JSON = ${JSON.stringify(this.formatsUrlJson.replace(/^"|"$/g, ''))};\nconst IMAGES_URL_JSON = ${JSON.stringify(this.imagesUrlJson.replace(/^"|"$/g, ''))};\n${WORKER_SOURCE_SUFFIX}`;
    const worker = new Worker(source, { eval: true });
    const entry: WorkerEntry = {
      worker,
      exited: new Promise<void>((resolve) => worker.once('exit', resolve)),
      terminated: false
    };
    this.live.add(entry);
    worker.on(
      'message',
      (message: {
        id?: string;
        ok?: boolean;
        code?: string;
        message?: string;
        result?: unknown;
      }) => {
        if (!message || typeof message.id !== 'string') return;
        const job = this.active.get(message.id);
        if (!job) return; // cancelled job: late results are dropped, never applied
        this.active.delete(message.id);
        clearTimeout(job.timer);
        job.signal?.removeEventListener('abort', job.onAbort);
        if (message.ok) job.resolve(message.result);
        else
          job.reject(
            // The kernel code rides along so the service can map the exact
            // legacy tool error; infrastructure codes stay distinguishable.
            typeof message.code === 'string' && message.code !== ''
              ? new KernelComputeError(message.code, String(message.message ?? 'unknown'))
              : new Error(`office: kernel compute failed: ${String(message.message ?? 'unknown')}`)
          );
        // The worker stays idle in the pool for reuse; concurrency is freed now.
        this.pump();
      }
    );
    worker.on('error', (error: Error) => {
      // A crashed worker fails every job it owns; the slot is recycled.
      for (const [id, job] of [...this.active]) {
        if (job.worker !== worker) continue;
        this.active.delete(id);
        clearTimeout(job.timer);
        job.signal?.removeEventListener('abort', job.onAbort);
        job.reject(new Error(`office: compute worker crashed: ${error.message}`));
      }
      this.live.delete(entry);
      this.pump();
    });
    worker.on('exit', () => {
      this.live.delete(entry);
    });
    return entry;
  }

  private execute(
    job: ComputeJob,
    remaining: number,
    windowDeadline: number,
    resolve: (value: unknown) => void,
    reject: (error: Error) => void,
    signal?: AbortSignal
  ): void {
    this.sequence += 1;
    const id = `compute-${this.sequence}`;
    const entry = this.spawnWorker();
    const finish = (error: Error): void => {
      if (!this.active.has(id)) return;
      this.active.delete(id);
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      // Terminate the actual CPU work and wait for the real exit event before
      // rejecting — a cancelled job can never resolve or write late results.
      const exit = this.terminateEntry(entry);
      void exit.then(() => {
        this.pump();
        reject(error);
      });
    };
    const onTimeout = (): void => {
      finish(new Error('office: compute exceeded its time budget and was terminated'));
    };
    const timer = setTimeout(() => {
      if (Date.now() >= windowDeadline)
        finish(new Error('office: compute exceeded the service window and was terminated'));
      else onTimeout();
    }, remaining);
    timer.unref();
    const onAbort = (): void => {
      finish(new Error('office: compute aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    this.active.set(id, {
      id,
      worker: entry.worker,
      resolve: resolve as (value: unknown) => void,
      reject,
      timer,
      onAbort,
      signal
    });
    entry.worker.postMessage({
      id,
      operation: job.operation,
      content: job.content ? Buffer.from(job.content) : undefined,
      inverseBefore: job.inverseBefore ? Buffer.from(job.inverseBefore) : undefined,
      inverseAfter: job.inverseAfter ? Buffer.from(job.inverseAfter) : undefined,
      format: job.format,
      sourceOffset: job.sourceOffset,
      sourceSearch: job.sourceSearch,
      wordSearch: job.wordSearch,
      wordTarget: job.wordTarget,
      sheetSearch: job.sheetSearch,
      sheetTarget: job.sheetTarget,
      sheetCatalogOnly: job.sheetCatalogOnly,
      pdfTarget: job.pdfTarget,
      pdfOptions: job.pdfOptions,
      commands: job.commands,
      plan: job.plan,
      title: job.title,
      theme: job.theme,
      target: job.target,
      assets: job.assets
        ? Object.fromEntries(
            Object.entries(job.assets).map(([key, bytes]) => [
              key,
              Buffer.from(bytes).toString('base64')
            ])
          )
        : undefined,
      spinMs: job.spinMs
    });
  }

  private pump(): void {
    while (!this.disposed && this.active.size < this.maxWorkers && this.queue.length > 0) {
      const entry = this.queue.shift()!;
      entry.run();
    }
  }
}
