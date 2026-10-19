import { mkdir, statfs } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * Personal local data-root layout (T02; contract frozen in
 * `.local/edge-cloud-agents/interfaces.md` §1).
 *
 * ```
 * dataRoot/
 *   config.yaml          # optional; infrastructure + plugin config, no secrets
 *   data/keeco.sqlite3   # the single SQLite owner database
 *   objects/             # FsBlobStore attachment layout (A03)
 *   work/  cache/  backups/  logs/
 * ```
 *
 * Resolution is pure path arithmetic — nothing is created or probed here, so
 * the entrypoint can compare layouts before touching disk. Defaulting (~/.keeco
 * vs. an Electron private directory) belongs to the host entry, not this
 * module; nothing scans or adopts pre-existing directories (explicit L-item
 * boundary).
 */

export interface PersonalDataLayout {
  readonly root: string;
  readonly databaseFile: string;
  readonly objectsDir: string;
  readonly workDir: string;
  readonly cacheDir: string;
  readonly backupsDir: string;
  readonly logsDir: string;
}

/** Free-space warning thresholds consumed by entry preflight (§1: 10% / 1 GiB). */
export const PERSONAL_DATA_CAPACITY_WARN_RATIO = 0.1;
export const PERSONAL_DATA_CAPACITY_WARN_BYTES = 1024 * 1024 * 1024;

export function resolvePersonalDataRoot(root: string): PersonalDataLayout {
  if (!root.trim()) throw new Error('Personal data root must be a non-empty path');
  const base = resolve(root);
  return {
    root: base,
    databaseFile: resolve(base, 'data', 'keeco.sqlite3'),
    objectsDir: resolve(base, 'objects'),
    workDir: resolve(base, 'work'),
    cacheDir: resolve(base, 'cache'),
    backupsDir: resolve(base, 'backups'),
    logsDir: resolve(base, 'logs')
  };
}

/** Creates the layout directories (owner-only). Idempotent. */
export async function ensurePersonalDataLayout(layout: PersonalDataLayout): Promise<void> {
  const parent = resolve(layout.root, 'data');
  await Promise.all(
    [
      parent,
      layout.objectsDir,
      layout.workDir,
      layout.cacheDir,
      layout.backupsDir,
      layout.logsDir
    ].map((directory) => mkdir(directory, { recursive: true, mode: 0o700 }))
  );
}

export interface PersonalDataCapacity {
  readonly freeBytes: number;
  readonly totalBytes: number;
  readonly warnRatio: number;
  readonly warnBytes: number;
  /** True when free space is under EITHER threshold — entry should warn, not block. */
  readonly warned: boolean;
}

/**
 * Capacity preflight over the filesystem that actually holds the data root.
 * The root directory must already exist (ensurePersonalDataLayout first);
 * failures propagate so callers never mistake a missing volume for free space.
 */
export async function measurePersonalDataCapacity(root: string): Promise<PersonalDataCapacity> {
  const stats = await statfs(resolve(root));
  const freeBytes = Number(stats.bsize) * Number(stats.bavail);
  const totalBytes = Number(stats.bsize) * Number(stats.blocks);
  return {
    freeBytes,
    totalBytes,
    warnRatio: PERSONAL_DATA_CAPACITY_WARN_RATIO,
    warnBytes: PERSONAL_DATA_CAPACITY_WARN_BYTES,
    warned:
      totalBytes > 0 &&
      (freeBytes / totalBytes < PERSONAL_DATA_CAPACITY_WARN_RATIO ||
        freeBytes < PERSONAL_DATA_CAPACITY_WARN_BYTES)
  };
}
