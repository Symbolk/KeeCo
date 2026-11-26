import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstatSync, watch as watchNative } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { watch } from 'chokidar';
import { ProjectError, type ProjectActor } from '../sessions/index.js';
import type { LocalProjectFolders } from '../projects/local-folders.js';

const execFileAsync = promisify(execFile);

type Observation = {
  root: string;
  close?: () => void | Promise<void>;
  epoch: string;
  revision: number;
  touched: number;
  rootMtimeMs: number;
  retryAt?: number;
  state: 'starting' | 'watching' | 'unavailable';
  trackedFiles?: Set<string>;
  trackedDirs?: Set<string>;
};
const ignoredDirectories = new Set([
  'node_modules',
  'dist',
  'target',
  '__pycache__',
  '.local',
  '.next',
  '.nuxt',
  '.cache',
  '.keeco',
  '.turbo',
  '.parcel-cache',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.venv',
  '.gradle',
  '.terraform',
  '.expo',
  '.dart_tool',
  '.metals',
  '.serverless'
]);
const ignoredPath = (
  name: string,
  stats?: { isDirectory(): boolean },
  trackedFiles?: ReadonlySet<string>,
  trackedDirs?: ReadonlySet<string>
) => {
  const parts = name.split(sep);
  if (parts.length > 33) return true;
  const normalized = sep === '/' ? name : name.split(sep).join('/');
  const inIgnoredDir = parts.some(
    (part, index) =>
      ignoredDirectories.has(part) && (index < parts.length - 1 || stats?.isDirectory())
  );
  if (inIgnoredDir) {
    if (stats?.isDirectory()) return !trackedDirs?.has(normalized);
    return !trackedFiles?.has(normalized);
  }
  return (
    parts[0] === '.git' && (['objects', 'logs'].includes(parts[1] ?? '') || name.endsWith('.lock'))
  );
};

async function readTrackedInIgnoredDirs(
  root: string
): Promise<{ files: Set<string>; dirs: Set<string> }> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', root, 'ls-files', '-z'], {
      timeout: 3000,
      maxBuffer: 8 * 1024 * 1024
    });
    const files = new Set<string>();
    const dirs = new Set<string>();
    for (const raw of stdout.split('\0')) {
      if (!raw) continue;
      const parts = raw.split('/');
      if (!parts.slice(0, -1).some((part) => ignoredDirectories.has(part))) continue;
      files.add(raw);
      let current = dirname(raw);
      while (current && current !== '.') {
        dirs.add(current);
        current = dirname(current);
      }
    }
    return { files, dirs };
  } catch {
    return { files: new Set(), dirs: new Set() };
  }
}

/** Ephemeral invalidation hints, never file versions, resource IDs or authorization evidence. */
export class LocalProjectChanges {
  // Watched entries per project: pathological trees must fall back to the same
  // authorized-read path as a full watcher pool, not grow kernel watch state.
  static readonly entryLimit = 100_000;
  private readonly observations = new Map<string, Observation>();
  private readonly closing = new Set<Promise<void>>();
  private active = true;
  private readonly sweep: ReturnType<typeof setInterval>;
  constructor(
    private readonly folders: Pick<LocalProjectFolders, 'access'>,
    private readonly limits: { entries?: number } = {}
  ) {
    this.sweep = setInterval(() => {
      const horizon = Date.now() - 60_000;
      for (const [key, entry] of this.observations)
        if (entry.touched < horizon) this.retire(key, entry);
    }, 15_000);
    this.sweep.unref();
  }
  private retire(key: string, entry: Observation) {
    if (this.observations.get(key) === entry) this.observations.delete(key);
    this.closeWatcher(entry);
  }
  private closeWatcher(entry: Observation) {
    const close = entry.close;
    if (!close) return;
    delete entry.close;
    const closing = Promise.resolve(close()).finally(() => this.closing.delete(closing));
    this.closing.add(closing);
    void closing.catch(() => {});
  }
  private refreshTrackedIgnored(
    key: string,
    entry: Observation,
    onAdded?: (addedFiles: string[]) => void
  ) {
    void readTrackedInIgnoredDirs(entry.root).then(({ files, dirs }) => {
      if (!this.active || this.observations.get(key) !== entry) return;
      const prevFiles = entry.trackedFiles;
      entry.trackedFiles = files;
      entry.trackedDirs = dirs;
      if (onAdded && files.size) {
        const added = [...files].filter((file) => !prevFiles?.has(file));
        if (added.length) onAdded(added);
      }
    });
  }
  private startWatcher(key: string, entry: Observation) {
    const { root } = entry;
    const unavailable = () => {
      if (entry.state === 'unavailable') return;
      entry.state = 'unavailable';
      entry.retryAt = Date.now() + 60_000;
      this.closeWatcher(entry);
    };
    // macOS supplies recursive FSEvents for a directory with one watcher.
    if (process.platform === 'darwin' && this.limits.entries === undefined) {
      try {
        this.refreshTrackedIgnored(key, entry);
        const watchStats = (name: string) => ({
          isDirectory: () => {
            try {
              return lstatSync(join(root, name)).isDirectory();
            } catch {
              return false;
            }
          }
        });
        const watcher = watchNative(root, { recursive: true, persistent: false }, (_, name) => {
          if (name === null) {
            entry.revision += 1;
            return;
          }
          if (name === '.git/index' || name === `.git${sep}index`) {
            this.refreshTrackedIgnored(key, entry);
          }
          if (!ignoredPath(name, watchStats(name), entry.trackedFiles, entry.trackedDirs))
            entry.revision += 1;
        });
        entry.close = () => watcher.close();
        watcher.on('error', unavailable);
        entry.state = 'watching';
      } catch {
        unavailable();
      }
      return;
    }

    const entries = new Set<string>();
    const limit = this.limits.entries ?? LocalProjectChanges.entryLimit;
    let stopped = false;
    const watcher = watch(root, {
      // Chokidar 4 only forwards asynchronous fs.watch errors in persistent mode.
      // Pool eviction and plugin disposal close the native handles explicitly.
      persistent: true,
      ignoreInitial: true,
      followSymlinks: false,
      depth: 32,
      usePolling: false,
      atomic: true,
      awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
      ignored: (path, stats) => {
        if (stopped) return true;
        const name = relative(root, path);
        if (ignoredPath(name, stats, entry.trackedFiles, entry.trackedDirs)) return true;
        if (!stats || !name || entries.has(name)) return false;
        if (entries.size < limit) {
          entries.add(name);
          return false;
        }
        stopped = true;
        queueMicrotask(unavailable);
        return true;
      }
    });
    const syncTracked = () =>
      this.refreshTrackedIgnored(key, entry, (added) => {
        if (!stopped) watcher.add(added.map((file) => join(root, file)));
      });
    syncTracked();
    entry.close = () => {
      stopped = true;
      entries.clear();
      const closing = watcher.close();
      // Chokidar removes listeners during close while discovery can still report errors.
      watcher.on('error', () => {});
      return closing;
    };
    watcher.on('all', (event, path) => {
      const rel = relative(root, path);
      if (rel === '.git/index' || rel === `.git${sep}index`) syncTracked();
      if (event === 'unlink' || event === 'unlinkDir') entries.delete(rel);
      entry.revision += 1;
    });
    watcher.on('ready', () => {
      if (entry.state === 'starting') entry.state = 'watching';
    });
    watcher.on('error', unavailable);
  }
  async observe(actor: ProjectActor, projectId: string) {
    if (!this.active) throw new ProjectError('project_unavailable', '文件变化监听已停用。');
    const key = `${actor.tenantId}:${actor.userId}:${projectId}`;
    let entry = this.observations.get(key);
    try {
      // Revalidate identity, project access and the chosen directory inode on every request.
      const access = await this.folders.access(actor, projectId);
      if (!this.active) throw new ProjectError('project_unavailable', '文件变化监听已停用。');
      entry = this.observations.get(key);
      if (entry && (entry.root !== access.path || (entry.retryAt ?? Infinity) <= Date.now())) {
        this.retire(key, entry);
        entry = undefined;
      }
      if (!entry) {
        // Bound dormant resources. A full watcher pool falls back to ordinary authorized reads.
        if (this.observations.size >= 32) return { state: 'unavailable' as const, revision: null };
        entry = {
          root: access.path,
          epoch: randomBytes(16).toString('hex'),
          revision: 0,
          touched: Date.now(),
          rootMtimeMs: 0,
          state: 'starting'
        };
        this.observations.set(key, entry);
        this.startWatcher(key, entry);
      }
      entry.touched = Date.now();
      await access.validate();
      // macOS can coalesce a rename and a subsequent unlink. Checking the root
      // mtime recovers direct-entry changes between client reconciliations.
      if (entry.state !== 'unavailable') {
        const observed = await lstat(entry.root).catch(() => {
          throw new ProjectError(
            'project_unavailable',
            '本地目录不可用或已被替换，请检查原文件夹。'
          );
        });
        if (!observed.isDirectory() || observed.isSymbolicLink())
          throw new ProjectError(
            'project_unavailable',
            '本地目录不可用或已被替换，请检查原文件夹。'
          );
        if (observed.mtimeMs > entry.rootMtimeMs) {
          entry.rootMtimeMs = observed.mtimeMs;
          entry.revision += 1;
        }
      }
      if (!this.active || this.observations.get(key) !== entry)
        throw new ProjectError('project_unavailable', '文件变化监听已停用。');
      return {
        state: entry.state,
        revision: entry.retryAt === undefined ? `${entry.epoch}:${entry.revision}` : null
      };
    } catch (error) {
      if (entry && this.observations.get(key) === entry) this.retire(key, entry);
      throw error;
    }
  }
  async dispose() {
    this.active = false;
    clearInterval(this.sweep);
    for (const [key, entry] of this.observations) this.retire(key, entry);
    await Promise.allSettled([...this.closing]);
  }
}
