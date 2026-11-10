import { randomBytes } from 'node:crypto';
import { relative, sep } from 'node:path';
import { watch, type FSWatcher } from 'chokidar';
import { ProjectError, type ProjectActor } from '../sessions/index.js';
import type { LocalProjectFolders } from '../projects/local-folders.js';

type Observation = {
  root: string;
  watcher: FSWatcher;
  epoch: string;
  revision: number;
  touched: number;
  state: 'starting' | 'watching' | 'unavailable';
};
const ignoredDirectories = new Set(['node_modules', 'dist', 'target', '__pycache__']);

/** Ephemeral invalidation hints, never file versions, resource IDs or authorization evidence. */
export class LocalProjectChanges {
  private readonly observations = new Map<string, Observation>();
  private readonly closing = new Set<Promise<void>>();
  private active = true;
  private readonly sweep: ReturnType<typeof setInterval>;
  constructor(private readonly folders: Pick<LocalProjectFolders, 'access'>) {
    this.sweep = setInterval(() => {
      for (const [key, entry] of this.observations)
        if (entry.touched < Date.now() - 60_000) this.retire(key, entry);
    }, 15_000);
    this.sweep.unref();
  }
  private retire(key: string, entry: Observation) {
    if (this.observations.get(key) === entry) this.observations.delete(key);
    const closing = entry.watcher.close().finally(() => this.closing.delete(closing));
    this.closing.add(closing);
    void closing.catch(() => {});
  }
  async observe(actor: ProjectActor, projectId: string) {
    if (!this.active) throw new ProjectError('project_unavailable', '文件变化监听已停用。');
    const key = `${actor.tenantId}:${actor.userId}:${projectId}`;
    try {
      // Revalidate identity, project access and the chosen directory inode on every request.
      const access = await this.folders.access(actor, projectId);
      if (!this.active) throw new ProjectError('project_unavailable', '文件变化监听已停用。');
      let entry = this.observations.get(key);
      if (entry && entry.root !== access.path) {
        this.retire(key, entry);
        entry = undefined;
      }
      if (!entry) {
        // Bound dormant resources. A full watcher pool falls back to ordinary authorized reads.
        if (this.observations.size >= 32) return { state: 'unavailable' as const, revision: null };
        const root = access.path;
        const watcher = watch(root, {
          persistent: false,
          ignoreInitial: true,
          followSymlinks: false,
          depth: 32,
          // macOS directory events can coalesce a rename and a subsequent unlink.
          usePolling: process.platform === 'darwin',
          atomic: true,
          awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
          ignored: (path) => {
            const parts = relative(root, path).split(sep);
            return (
              parts.some((part) => ignoredDirectories.has(part)) ||
              (parts[0] === '.git' &&
                (['objects', 'logs'].includes(parts[1] ?? '') || path.endsWith('.lock')))
            );
          }
        });
        const created: Observation = {
          root,
          watcher,
          epoch: randomBytes(16).toString('hex'),
          revision: 0,
          touched: Date.now(),
          state: 'starting'
        };
        this.observations.set(key, created);
        watcher.on('all', () => {
          created.revision += 1;
        });
        watcher.on('ready', () => {
          if (created.state === 'starting') created.state = 'watching';
        });
        watcher.on('error', () => {
          created.state = 'unavailable';
          created.revision += 1;
        });
        entry = created;
      }
      entry.touched = Date.now();
      await access.validate();
      if (!this.active || this.observations.get(key) !== entry)
        throw new ProjectError('project_unavailable', '文件变化监听已停用。');
      return { state: entry.state, revision: `${entry.epoch}:${entry.revision}` };
    } catch (error) {
      const entry = this.observations.get(key);
      if (entry) this.retire(key, entry);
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
