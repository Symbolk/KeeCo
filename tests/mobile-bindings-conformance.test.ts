import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';

import {
  MobileSecureStorageError,
  assertSecureStorageBindingShape,
  openMobileSecureStorage,
  type SecureStorageBinding
} from '../apps/mobile/src/secure-storage.js';
import {
  createMobilePrivateFileStore,
  type PrivateFilesBinding
} from '../apps/mobile/src/private-files.js';
import {
  describePrivateFilesBindingContract,
  describeSecureStorageBindingContract
} from './helpers/mobile-binding-contracts.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';

/**
 * Mobile host binding conformance (A05, EC-07 / G6 slice 4).
 *
 * M1/M2 are only enterable on a host that implements four bindings. No real
 * mobile shell exists in this workspace, so the honest software half is the
 * CONTRACT: the Node adapters below pass the same suites a future iOS/Android
 * adapter must pass, and the seams above them map binding failures to typed
 * refusals. Real Keychain/Keystore, native SQLite ABI and provisioning remain
 * blocked and are declared in `apps/desktop/host-support.json`.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

const roots: string[] = [];

afterAll(async () => {
  await Promise.all(
    roots.splice(0).map((path) => rm(path, { recursive: true, force: true }).catch(() => undefined))
  );
});

/** The simplest correct host: one slot per key, synchronous, no persistence. */
class MemorySecureStorageBinding implements SecureStorageBinding {
  private readonly values = new Map<string, string>();

  get(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  set(key: string, value: string): void {
    this.values.set(key, value);
  }

  delete(key: string): void {
    this.values.delete(key);
  }
}

/** A native store whose platform calls fail, to prove failures become typed. */
class FailingSecureStorageBinding implements SecureStorageBinding {
  constructor(private readonly failure: 'read' | 'write' | 'delete') {}

  get(): string | null {
    if (this.failure === 'read') throw new Error('platform keystore unavailable');
    return null;
  }

  set(): void {
    if (this.failure === 'write') throw new Error('platform keystore unavailable');
  }

  delete(): void {
    if (this.failure === 'delete') throw new Error('platform keystore unavailable');
  }
}

/** Test adapter over a private temp directory; writes replace atomically. */
class TempPrivateFilesBinding implements PrivateFilesBinding {
  constructor(private readonly directory: string) {}

  private path(name: string): string {
    if (
      name.length === 0 ||
      name.includes('/') ||
      name.includes('\\') ||
      name === '.' ||
      name === '..'
    ) {
      // The port guarantees flat names; a violation is a programming error and
      // must never reach the host directory.
      throw new Error(`private files binding refused a non-flat name: ${JSON.stringify(name)}`);
    }
    return join(this.directory, name);
  }

  async read(name: string): Promise<string | null> {
    return readFile(this.path(name), 'utf8').catch(() => null);
  }

  async write(name: string, contents: string): Promise<void> {
    const target = this.path(name);
    const temporary = `${target}.writing-${process.pid}-${Math.random().toString(16).slice(2)}`;
    await writeFile(temporary, contents);
    await rename(temporary, target);
  }

  async remove(name: string): Promise<void> {
    await rm(this.path(name), { force: true });
  }

  async list(): Promise<readonly string[]> {
    const entries = await readdir(this.directory, { withFileTypes: true });
    return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  }
}

async function privateFilesFixture(): Promise<{
  binding: TempPrivateFilesBinding;
  close: () => Promise<void>;
}> {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-private-files-'));
  roots.push(directory);
  await mkdir(directory, { recursive: true });
  return {
    binding: new TempPrivateFilesBinding(directory),
    close: async () => {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  };
}

describeSecureStorageBindingContract('node in-memory adapter', () => ({
  binding: new MemorySecureStorageBinding()
}));

describePrivateFilesBindingContract('node temp-directory adapter', privateFilesFixture);

describe('secure-storage seam over the binding', () => {
  it('loads, replaces and clears the single device credential slot', () => {
    const storage = openMobileSecureStorage(new MemorySecureStorageBinding());
    expect(storage.loadDeviceCredential()).toBeNull();
    storage.saveDeviceCredential('credential-v1');
    expect(storage.loadDeviceCredential()).toBe('credential-v1');
    storage.saveDeviceCredential('credential-v2');
    expect(storage.loadDeviceCredential()).toBe('credential-v2');
    storage.clearDeviceCredential();
    expect(storage.loadDeviceCredential()).toBeNull();
  });

  it('maps platform failures to typed refusals without echoing values', () => {
    const read = openMobileSecureStorage(new FailingSecureStorageBinding('read'));
    expect(() => read.loadDeviceCredential()).toThrow(MobileSecureStorageError);
    try {
      read.loadDeviceCredential();
    } catch (error) {
      expect((error as MobileSecureStorageError).code).toBe('mobile_secure_storage_unreadable');
    }

    const write = openMobileSecureStorage(new FailingSecureStorageBinding('write'));
    try {
      write.saveDeviceCredential('secret-value');
    } catch (error) {
      expect((error as MobileSecureStorageError).code).toBe('mobile_secure_storage_unwritable');
      expect((error as Error).message).not.toContain('secret-value');
    }

    const remove = openMobileSecureStorage(new FailingSecureStorageBinding('delete'));
    try {
      remove.clearDeviceCredential();
    } catch (error) {
      expect((error as MobileSecureStorageError).code).toBe('mobile_secure_storage_unremovable');
    }
  });

  it('refuses a half-implemented binding at open, not mid-pairing', () => {
    const partial = { get: () => null, set: () => undefined } as unknown as SecureStorageBinding;
    expect(() => assertSecureStorageBindingShape(partial)).toThrow(TypeError);
    expect(() => openMobileSecureStorage(partial)).toThrow(TypeError);
  });
});

describe('private-files store over the binding', () => {
  it('bounds per-file size and file count with typed outcomes, never silent eviction', async () => {
    const { binding, close } = await privateFilesFixture();
    try {
      const store = createMobilePrivateFileStore(binding, {
        maxFiles: 2,
        maxBytes: 1024,
        maxValueBytes: 8
      });

      const tooLarge = await store.write('big', '0123456789');
      expect(tooLarge).toMatchObject({ ok: false, reason: 'mobile_private_file_too_large' });

      expect(await store.write('a', '1234')).toMatchObject({ ok: true, bytes: 4 });
      expect(await store.write('b', '1234')).toMatchObject({ ok: true, bytes: 4 });
      // A third file is refused while replacing an existing one still fits.
      expect(await store.write('c', '1')).toMatchObject({
        ok: false,
        reason: 'mobile_private_file_store_full'
      });
      expect(await store.write('a', '12')).toMatchObject({ ok: true, bytes: 2 });

      expect(await store.list()).toEqual(['a', 'b']);
      expect(await store.usage()).toEqual({ files: 2, bytes: 6 });
    } finally {
      await close();
    }
  });

  it('refuses names that could escape the flat directory', async () => {
    const { binding, close } = await privateFilesFixture();
    try {
      const store = createMobilePrivateFileStore(binding);
      await expect(store.write('../escape', 'x')).rejects.toMatchObject({
        code: 'mobile_private_file_invalid_name'
      });
      await expect(store.read('nested/file')).rejects.toMatchObject({
        code: 'mobile_private_file_invalid_name'
      });
    } finally {
      await close();
    }
  });
});

async function sqliteFixture(): Promise<{ binding: NodeSqliteBinding; close: () => void }> {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-sqlite-'));
  roots.push(directory);
  const path = join(directory, 'mobile.sqlite3');
  const binding = new NodeSqliteBinding(path, new DatabaseSync(path));
  return { binding, close: () => binding.close() };
}

/**
 * The third binding in the same conformance face (R42 title: secure-storage /
 * private-files / sqlite). The adapter is the shared Node test adapter — NOT a
 * shipped mobile shell: real Keychain/Keystore, native SQLite ABI and
 * provisioning stay blocked in `apps/desktop/host-support.json`, so these
 * assertions must never be read as evidence of a device-host implementation.
 */
describe('sqlite binding contract (node adapter)', () => {
  it('classifies reads and writes exactly as the port requires', async () => {
    const { binding, close } = await sqliteFixture();
    try {
      expect(binding.exclusive).toBe(true);
      expect(binding.path.endsWith('mobile.sqlite3')).toBe(true);

      expect(binding.execute('CREATE TABLE notes (body TEXT)', [])).toEqual({
        read: false,
        rows: [],
        changes: 0
      });
      expect(binding.execute('INSERT INTO notes (body) VALUES (?)', ['hello'])).toEqual({
        read: false,
        rows: [],
        changes: 1
      });
      expect(binding.execute('SELECT body FROM notes', [])).toEqual({
        read: true,
        rows: [{ body: 'hello' }],
        changes: 0
      });

      binding.close();
      expect(() => binding.close()).not.toThrow();
      expect(() => binding.execute('SELECT 1', [])).toThrow(/not open/u);
    } finally {
      close();
    }
  });

  it('runs multi-statement scripts, one statement per semicolon', async () => {
    const { binding, close } = await sqliteFixture();
    try {
      binding.executeScript(
        'CREATE TABLE a (x INTEGER); CREATE TABLE b (y INTEGER); INSERT INTO a (x) VALUES (7);'
      );
      expect(binding.execute('SELECT x FROM a', []).rows).toEqual([{ x: 7 }]);
      expect(binding.execute('SELECT y FROM b', []).rows).toEqual([]);
    } finally {
      close();
    }
  });

  it('fails closed on integers beyond ±(2^53 − 1) instead of rounding', async () => {
    const { binding, close } = await sqliteFixture();
    try {
      expect(binding.execute('SELECT 9007199254740991 AS n', []).rows).toEqual([
        { n: 9007199254740991 }
      ]);
      expect(() => binding.execute('SELECT 9007199254740993 AS n', [])).toThrow(
        /sqlite_integer_out_of_range/u
      );

      let code: string | undefined;
      try {
        binding.execute('SELECT -9007199254740993 AS n', []);
      } catch (error) {
        code = (error as { code?: string }).code;
      }
      expect(code).toBe('sqlite_integer_out_of_range');
    } finally {
      close();
    }
  });
});
