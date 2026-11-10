import { describe, expect, it } from 'vitest';

import {
  MobilePrivateFilesError,
  createMobilePrivateFileStore,
  createMobilePrivateReadCache,
  createMobileReadSurface,
  type MobileReadCachePort,
  type MobileShellHost,
  type PrivateFilesBinding
} from '../apps/mobile/src/index.js';

/**
 * M1 private-files adapter (A05 host side, design E/07).
 *
 * `private-files.ts` is the durable side of two M1 claims: local persistent
 * data (bounded flat files instead of an arbitrary filesystem) and cached
 * reads that survive a relaunch. This file pins the parts that protect user
 * data and host containment:
 *
 * - names are flat and validated before reaching the binding, so no call can
 *   escape the private directory;
 * - bounds REFUSE instead of evicting; a replaced file frees only its own old
 *   bytes (the exact accounting bug a naive `total + new > max` check has);
 * - the read cache hashes keys into file names and verifies the full key in
 *   the envelope, so a collision is a miss rather than another page's data;
 * - a corrupt or foreign envelope is removed, never guessed;
 * - eviction is oldest-first, and an over-size value is not cached;
 * - the M0 surface reads through the durable cache after a relaunch, and a
 *   cache-write failure does not fail a fetched, validated read.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

class MemoryPrivateFiles implements PrivateFilesBinding {
  readonly files = new Map<string, string>();
  failWrites = false;

  async read(name: string): Promise<string | null> {
    return this.files.get(name) ?? null;
  }

  async write(name: string, contents: string): Promise<void> {
    if (this.failWrites) throw new Error('disk full');
    this.files.set(name, contents);
  }

  async remove(name: string): Promise<void> {
    this.files.delete(name);
  }

  async list(): Promise<readonly string[]> {
    return [...this.files.keys()];
  }
}

/**
 * The cache's file-name hash is intentionally private; the foreign-envelope
 * case still needs to place a file exactly where key A would look. Duplicating
 * FNV-1a here keeps that placement honest instead of exporting the hash.
 */
function fnv1a64(text: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

const failureOf = async (run: () => Promise<unknown>): Promise<MobilePrivateFilesError> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof MobilePrivateFilesError) return error;
    throw error;
  }
  throw new Error('the call resolved; this case must fail');
};

describe('data: mobile private file store', () => {
  it('round-trips flat names and exposes only flat names', async () => {
    const binding = new MemoryPrivateFiles();
    binding.files.set('../escape', 'hostile');
    const store = createMobilePrivateFileStore(binding);

    expect(await store.write('draft-1', 'hello')).toEqual({
      ok: true,
      name: 'draft-1',
      bytes: 5
    });
    expect(await store.read('draft-1')).toBe('hello');
    expect(await store.list()).toEqual(['draft-1']);
    expect(await store.usage()).toEqual({ files: 1, bytes: 5 });
    await store.remove('draft-1');
    expect(await store.read('draft-1')).toBeNull();
    expect(await store.read('missing')).toBeNull();
  });

  it('refuses separators, traversal and over-long names with a typed error', async () => {
    const store = createMobilePrivateFileStore(new MemoryPrivateFiles());

    for (const name of ['../etc/passwd', 'a/b', '..', '.hidden', '', 'x'.repeat(129)]) {
      const error = await failureOf(() => store.read(name));
      expect(error.code, name).toBe('mobile_private_file_invalid_name');
    }
  });

  it('refuses a value over the per-file bound without touching the store', async () => {
    const binding = new MemoryPrivateFiles();
    const store = createMobilePrivateFileStore(binding, { maxValueBytes: 4 });

    const outcome = await store.write('note', 'hello');

    expect(outcome).toMatchObject({ ok: false, reason: 'mobile_private_file_too_large' });
    expect(binding.files.size).toBe(0);
  });

  it('refuses a new file at the file bound instead of evicting an old one', async () => {
    const binding = new MemoryPrivateFiles();
    const store = createMobilePrivateFileStore(binding, { maxFiles: 2 });

    expect((await store.write('one', 'a')).ok).toBe(true);
    expect((await store.write('two', 'b')).ok).toBe(true);
    const third = await store.write('three', 'c');

    expect(third).toMatchObject({ ok: false, reason: 'mobile_private_file_store_full' });
    expect(await store.list()).toEqual(['one', 'two']);
    // Replacing an existing file is still allowed at the file bound.
    expect((await store.write('one', 'A')).ok).toBe(true);
  });

  it('accounts only the replaced size against the byte bound', async () => {
    const binding = new MemoryPrivateFiles();
    const store = createMobilePrivateFileStore(binding, { maxBytes: 10 });
    expect((await store.write('one', 'abcdefgh')).ok).toBe(true);
    expect((await store.write('two', 'ij')).ok).toBe(true);

    // 8 + 2 fills the bound; growing `one` to 9 would make 11 > 10.
    const grown = await store.write('one', 'abcdefghi');
    expect(grown).toMatchObject({ ok: false, reason: 'mobile_private_file_store_full' });
    // Shrinking is always allowed, and a same-size rewrite counts once.
    expect((await store.write('one', '123')).ok).toBe(true);
    expect((await store.write('one', '456')).ok).toBe(true);
    expect(await store.usage()).toEqual({ files: 2, bytes: 5 });
  });

  it('refuses a binding that does not carry the whole port', async () => {
    const partial = {
      read: async () => null,
      write: async () => undefined,
      remove: async () => undefined
    } as unknown as PrivateFilesBinding;

    const error = await failureOf(async () => createMobilePrivateFileStore(partial));
    expect(error.code).toBe('mobile_private_file_binding_invalid');
  });

  it('rejects a non-positive bound at construction', () => {
    expect(() => createMobilePrivateFileStore(new MemoryPrivateFiles(), { maxFiles: 0 })).toThrow(
      TypeError
    );
  });
});

describe('data: durable mobile read cache', () => {
  it('caches under a hashed file name and restores value + fetchedAt on relaunch', async () => {
    const binding = new MemoryPrivateFiles();
    const cache = createMobilePrivateReadCache(binding);
    const key = 'mobile-read:/api/v1/me';

    await cache.write(key, { value: { name: 'Ada' }, fetchedAt: 42 });

    const names = [...binding.files.keys()];
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^read-[0-9a-f]{16}$/u);
    expect(names[0]).not.toContain('/api/v1/me');

    // A second instance simulates a relaunch: the same binding, no memory.
    const relaunched = createMobilePrivateReadCache(binding);
    expect(await relaunched.read(key)).toEqual({ value: { name: 'Ada' }, fetchedAt: 42 });
  });

  it('treats a corrupt envelope as a miss and removes it', async () => {
    const binding = new MemoryPrivateFiles();
    const cache = createMobilePrivateReadCache(binding);
    const key = 'mobile-read:/api/v1/me';
    binding.files.set(`read-${fnv1a64(key)}`, '{not json');

    expect(await cache.read(key)).toBeUndefined();
    expect(binding.files.size).toBe(0);
  });

  it('treats a foreign key in the same file as a collision miss, never another page', async () => {
    const binding = new MemoryPrivateFiles();
    const cache = createMobilePrivateReadCache(binding);
    const key = 'mobile-read:/api/v1/me';
    binding.files.set(
      `read-${fnv1a64(key)}`,
      JSON.stringify({ version: 1, key: 'mobile-read:/api/v1/admin', fetchedAt: 1, value: 'x' })
    );

    expect(await cache.read(key)).toBeUndefined();
    expect(binding.files.size).toBe(0);
  });

  it('evicts the oldest fetched entry when the entry bound is reached', async () => {
    const binding = new MemoryPrivateFiles();
    const cache = createMobilePrivateReadCache(binding, { maxEntries: 2 });
    const key = (id: string): string => `mobile-read:/api/v1/${id}`;

    await cache.write(key('a'), { value: 'a', fetchedAt: 1 });
    await cache.write(key('b'), { value: 'b', fetchedAt: 2 });
    await cache.write(key('c'), { value: 'c', fetchedAt: 3 });

    expect(await cache.read(key('a'))).toBeUndefined();
    expect(await cache.read(key('b'))).toEqual({ value: 'b', fetchedAt: 2 });
    expect(await cache.read(key('c'))).toEqual({ value: 'c', fetchedAt: 3 });
    expect(binding.files.size).toBe(2);
  });

  it('rewrites one key at the bound without evicting anything', async () => {
    const binding = new MemoryPrivateFiles();
    const cache = createMobilePrivateReadCache(binding, { maxEntries: 1 });
    const key = 'mobile-read:/api/v1/me';

    await cache.write(key, { value: 1, fetchedAt: 1 });
    await cache.write(key, { value: 2, fetchedAt: 2 });

    expect(await cache.read(key)).toEqual({ value: 2, fetchedAt: 2 });
    expect(binding.files.size).toBe(1);
  });

  it('does not cache an over-size envelope and never throws into the read path', async () => {
    const binding = new MemoryPrivateFiles();
    const cache = createMobilePrivateReadCache(binding, { maxValueBytes: 32 });
    const key = 'mobile-read:/api/v1/me';

    await expect(
      cache.write(key, { value: 'x'.repeat(64), fetchedAt: 1 })
    ).resolves.toBeUndefined();
    expect(await cache.read(key)).toBeUndefined();
    expect(binding.files.size).toBe(0);
  });

  it('rejects a prefix that would break the flat-name rule', () => {
    expect(() =>
      createMobilePrivateReadCache(new MemoryPrivateFiles(), { prefix: '/nested/' })
    ).toThrow(TypeError);
  });
});

describe('data: M0 read surface over the durable cache', () => {
  const host = (options: {
    online: boolean;
    cache: MobileReadCachePort;
    request: () => Promise<unknown>;
    now: () => number;
  }): MobileShellHost => ({
    environment: { secureContext: true, online: options.online, shell: 'pwa' },
    cache: options.cache,
    request: options.request,
    now: options.now
  });

  it('serves a cached page after relaunch, marked stale with its original fetchedAt', async () => {
    const binding = new MemoryPrivateFiles();
    const cache = createMobilePrivateReadCache(binding);
    const first = await createMobileReadSurface(
      host({ online: true, cache, request: async () => ({ me: 'Ada' }), now: () => 5 })
    ).read('/api/v1/me', (value) => String((value as { me: string }).me));
    expect(first).toMatchObject({ ok: true, value: 'Ada', source: 'network', stale: false });

    const relaunched = createMobileReadSurface(
      host({
        online: false,
        cache: createMobilePrivateReadCache(binding),
        request: async () => {
          throw new Error('offline');
        },
        now: () => 9
      })
    );
    const second = await relaunched.read('/api/v1/me', (value) =>
      String((value as { me: string }).me)
    );
    expect(second).toMatchObject({
      ok: true,
      value: 'Ada',
      source: 'cache',
      stale: true,
      fetchedAt: 5,
      ageMs: 4
    });
  });

  it('still returns the fetched value when the cache write fails', async () => {
    const binding = new MemoryPrivateFiles();
    binding.failWrites = true;
    const cache = createMobilePrivateReadCache(binding);

    const surface = createMobileReadSurface(
      host({ online: true, cache, request: async () => 7, now: () => 5 })
    );
    expect(await surface.read('/api/v1/me', (value) => Number(value))).toMatchObject({
      ok: true,
      value: 7,
      source: 'network'
    });

    // The failed cache is visible, not hidden: offline now reports uncached.
    const offline = createMobileReadSurface(
      host({
        online: false,
        cache,
        request: async () => {
          throw new Error('offline');
        },
        now: () => 9
      })
    );
    expect(await offline.read('/api/v1/me', (value) => Number(value))).toMatchObject({
      ok: false,
      reason: 'mobile_read_offline_uncached'
    });
  });
});
