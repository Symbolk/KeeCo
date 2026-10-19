import { describe, expect, it } from 'vitest';

import { MobileShellHostError, createMobileShellHost } from '../apps/mobile/host/shell-host.js';
import {
  createMobileReadSurface,
  type MobileEnvironment,
  type MobileReadCachePort,
  type PrivateFilesBinding
} from '../apps/mobile/src/index.js';

/**
 * Host-side mobile shell assembly (A05, design E/07).
 *
 * `createMobileShellHost` is the seam that lets the durable read cache added
 * in `src/private-files.ts` actually reach the M0 surface, and that refuses
 * the compositions which would quietly overstate durability:
 *
 * 1. a `privateFiles` binding builds the durable cache, and a relaunched
 *    shell reads the previous launch's value offline (stale, original
 *    `fetchedAt`) instead of reporting an uncached miss;
 * 2. an explicit cache port is used verbatim (no wrapping, no second cache);
 * 3. both sources, or neither, are typed refusals — never a silent pick, and
 *    never an invented in-memory fallback;
 * 4. `cacheLimits` without a `privateFiles` binding is refused rather than
 *    ignored, and malformed bindings are refused before any cache is built;
 * 5. the environment passes through untouched and the returned host is
 *    frozen, so a later caller cannot upgrade its own claims.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

class MemoryPrivateFiles implements PrivateFilesBinding {
  readonly files = new Map<string, string>();

  async read(name: string): Promise<string | null> {
    return this.files.get(name) ?? null;
  }

  async write(name: string, contents: string): Promise<void> {
    this.files.set(name, contents);
  }

  async remove(name: string): Promise<void> {
    this.files.delete(name);
  }

  async list(): Promise<readonly string[]> {
    return [...this.files.keys()];
  }
}

const environment = (overrides: Partial<MobileEnvironment> = {}): MobileEnvironment => ({
  secureContext: true,
  online: true,
  shell: 'pwa',
  ...overrides
});

const memoryCache = (): MobileReadCachePort & {
  entries: Map<string, { value: unknown; fetchedAt: number }>;
} => {
  const entries = new Map<string, { value: unknown; fetchedAt: number }>();
  return {
    entries,
    async read(key) {
      return entries.get(key);
    },
    async write(key, read) {
      entries.set(key, read);
    }
  };
};

const failureCode = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(MobileShellHostError);
    return (error as MobileShellHostError).code;
  }
  throw new Error('the call resolved; this case must fail');
};

describe('data: mobile shell host assembly', () => {
  it('keeps a validated read across a relaunch through the private-files cache', async () => {
    const binding = new MemoryPrivateFiles();
    const env = environment();

    const first = createMobileShellHost({
      environment: env,
      privateFiles: binding,
      request: async () => ({ value: 7 }),
      now: () => 5
    });
    expect(first.environment).toBe(env);

    const online = createMobileReadSurface(first);
    const fetched = await online.read('/api/v1/mobile/home', (value) => value);
    expect(fetched).toMatchObject({ ok: true, source: 'network', stale: false, fetchedAt: 5 });
    expect([...binding.files.keys()]).toEqual([expect.stringMatching(/^read-[0-9a-f]{16}$/u)]);

    // A second launch: same app-private directory, no network at all.
    const second = createMobileShellHost({
      environment: environment({ online: false }),
      privateFiles: binding,
      request: async () => {
        throw new Error('offline');
      },
      now: () => 9
    });
    const offline = createMobileReadSurface(second);
    const cached = await offline.read('/api/v1/mobile/home', (value) => value);
    expect(cached).toEqual({
      ok: true,
      value: { value: 7 },
      source: 'cache',
      stale: true,
      fetchedAt: 5,
      ageMs: 4
    });
  });

  it('uses an explicit cache verbatim instead of wrapping it', () => {
    const cache = memoryCache();
    const host = createMobileShellHost({
      environment: environment(),
      cache,
      request: async () => ({ ok: true }),
      now: () => 1
    });
    expect(host.cache).toBe(cache);
    expect(Object.isFrozen(host)).toBe(true);
  });

  it('refuses both cache sources and refuses neither', () => {
    expect(
      failureCode(() =>
        createMobileShellHost({
          environment: environment(),
          cache: memoryCache(),
          privateFiles: new MemoryPrivateFiles(),
          request: async () => ({}),
          now: () => 0
        })
      )
    ).toBe('mobile_shell_host_cache_ambiguous');

    expect(
      failureCode(() =>
        createMobileShellHost({
          environment: environment(),
          request: async () => ({}),
          now: () => 0
        })
      )
    ).toBe('mobile_shell_host_cache_required');
  });

  it('refuses bounds that would not have been applied, and malformed bindings', () => {
    expect(
      failureCode(() =>
        createMobileShellHost({
          environment: environment(),
          cache: memoryCache(),
          cacheLimits: { maxEntries: 4 },
          request: async () => ({}),
          now: () => 0
        })
      )
    ).toBe('mobile_shell_host_binding_invalid');

    const invalid = [
      null,
      { environment: null, request: async () => ({}), now: () => 0, cache: memoryCache() },
      { environment: environment(), request: 1, now: () => 0, cache: memoryCache() },
      { environment: environment(), request: async () => ({}), now: 0, cache: memoryCache() },
      { environment: environment(), request: async () => ({}), now: () => 0, cache: 1 },
      {
        environment: environment(),
        request: async () => ({}),
        now: () => 0,
        privateFiles: 'files'
      }
    ];
    for (const options of invalid) {
      expect(failureCode(() => createMobileShellHost(options as never))).toBe(
        'mobile_shell_host_binding_invalid'
      );
    }
  });
});
