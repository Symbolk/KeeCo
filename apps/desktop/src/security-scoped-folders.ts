import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import type { SafeStorageLike } from './vault.js';

type Bookmark = { path: string; bookmark: string };

/** Host-owned OS grants. Bookmarks never cross the renderer or HTTP boundary. */
export class SecurityScopedFolders {
  private entries = new Map<string, string>();
  private leases = new Map<string, () => void>();
  private writes: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly storage: SafeStorageLike,
    private readonly startAccess: (bookmark: string) => () => void,
    private readonly unavailable: () => void
  ) {}

  /** Restore before spawning children so they inherit the active sandbox grants. */
  async restore(): Promise<void> {
    let encrypted: Buffer;
    try {
      encrypted = await readFile(this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    if (!this.storage.isEncryptionAvailable())
      throw new Error('folder_grants_keychain_unavailable');
    const saved: unknown = JSON.parse(this.storage.decryptString(encrypted));
    if (!Array.isArray(saved) || saved.length > 1024) throw new Error('folder_grants_invalid');
    const entries = saved.map((value: unknown): Bookmark => {
      if (
        !value ||
        typeof value !== 'object' ||
        !('path' in value) ||
        !('bookmark' in value) ||
        typeof value.path !== 'string' ||
        !isAbsolute(value.path) ||
        typeof value.bookmark !== 'string' ||
        !value.bookmark
      )
        throw new Error('folder_grants_invalid');
      return { path: value.path, bookmark: value.bookmark };
    });
    this.entries = new Map(entries.map(({ path, bookmark }) => [path, bookmark]));
    for (const [path, bookmark] of this.entries) {
      try {
        this.leases.set(path, this.startAccess(bookmark));
      } catch {
        // A removed/revoked folder must not prevent access to other projects.
        // Keep its receipt so choosing it again can replace the failed grant.
        this.unavailable();
      }
    }
  }

  remember(path: string, bookmark: string | undefined): Promise<void> {
    const write = this.writes
      .catch(() => {})
      .then(async () => {
        if (!isAbsolute(path) || !bookmark) throw new Error('folder_grant_missing');
        if (!this.storage.isEncryptionAvailable())
          throw new Error('folder_grants_keychain_unavailable');
        if (!this.entries.has(path) && this.entries.size >= 1024)
          throw new Error('folder_grants_limit');
        const stop = this.startAccess(bookmark);
        const next = new Map(this.entries).set(path, bookmark);
        const temporary = `${this.file}.${randomBytes(12).toString('hex')}.tmp`;
        try {
          const encrypted = this.storage.encryptString(
            JSON.stringify([...next].map(([path, bookmark]) => ({ path, bookmark })))
          );
          await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
          await writeFile(temporary, encrypted, { mode: 0o600, flag: 'wx' });
          await rename(temporary, this.file);
        } catch (error) {
          stop();
          throw error;
        } finally {
          await rm(temporary, { force: true });
        }
        this.leases.get(path)?.();
        this.leases.set(path, stop);
        this.entries = next;
      });
    this.writes = write;
    return write;
  }

  async close(): Promise<void> {
    await this.writes.catch(() => {});
    for (const stop of this.leases.values()) stop();
    this.leases.clear();
  }
}
