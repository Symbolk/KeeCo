/**
 * Host-side shell assembly (A05, design E/07).
 *
 * `pwa-shell.ts` is the browser-safe M0 surface; it runs over a host-provided
 * `MobileShellHost` (environment, request, clock, cache). Until now every host
 * had to build that object by hand, and the durable read cache added in
 * `src/private-files.ts` had no caller: a shell with an app-private directory
 * could still end up on a memory-only cache without noticing. This module is
 * the host half of the contract — it turns the platform pieces a shell
 * actually has into the exact host object, in one place, with refusals instead
 * of silent defaults.
 *
 * The rules encoded here:
 *
 * - Exactly one cache source. An explicit `cache` and a `privateFiles`
 *   binding are mutually exclusive: silently preferring either would drop the
 *   other's durability guarantee without a word, so both together are refused
 *   (`mobile_shell_host_cache_ambiguous`). Neither is refused too
 *   (`mobile_shell_host_cache_required`) — an in-memory fallback invented here
 *   would make "cached reads" true until the first relaunch, which is exactly
 *   the kind of claim this package must not manufacture.
 * - Bounds belong to the cache this module builds. `cacheLimits` next to an
 *   explicit `cache` is refused rather than ignored: the caller would believe
 *   a bound was applied that never was.
 * - The environment passes through untouched. Tier admission stays
 *   `entry.ts`'s decision; composing a host never upgrades a claim.
 *
 * Not re-exported from the browser-safe barrel: a platform shell (Electron
 * main, native shell bridge) builds this in its own process.
 */

import type { MobileEnvironment } from '../src/entry.js';
import {
  createMobilePrivateReadCache,
  type MobilePrivateReadCacheOptions,
  type PrivateFilesBinding
} from '../src/private-files.js';
import type { MobileReadCachePort, MobileShellHost } from '../src/pwa-shell.js';

export type MobileShellHostFailureCode =
  | 'mobile_shell_host_cache_required'
  | 'mobile_shell_host_cache_ambiguous'
  | 'mobile_shell_host_binding_invalid';

export class MobileShellHostError extends Error {
  constructor(
    readonly code: MobileShellHostFailureCode,
    message: string
  ) {
    super(message);
    this.name = 'MobileShellHostError';
  }
}

export interface MobileShellHostOptions {
  /** The environment `entry.ts` will admit; passed through untouched. */
  readonly environment: MobileEnvironment;
  /** Performs one same-origin GET and resolves the decoded JSON body. */
  readonly request: (path: string) => Promise<unknown>;
  /** Epoch-millisecond clock recorded as `fetchedAt`. */
  readonly now: () => number;
  /** A cache the shell owns; mutually exclusive with `privateFiles`. */
  readonly cache?: MobileReadCachePort;
  /** The app-private flat directory the durable read cache lives in. */
  readonly privateFiles?: PrivateFilesBinding;
  /** Bounds for the cache built over `privateFiles` (ignored by an explicit cache). */
  readonly cacheLimits?: MobilePrivateReadCacheOptions;
}

const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Builds the `MobileShellHost` an M0/M1 shell runs on. Refusals are typed
 * errors (composition bugs are loud, never silently downgraded).
 */
export function createMobileShellHost(options: MobileShellHostOptions): MobileShellHost {
  if (!isObject(options)) {
    throw new MobileShellHostError(
      'mobile_shell_host_binding_invalid',
      'mobile shell host options must be an object'
    );
  }
  const { environment, request, now, cache, privateFiles, cacheLimits } = options;
  if (!isObject(environment)) {
    throw new MobileShellHostError(
      'mobile_shell_host_binding_invalid',
      'mobile shell host environment must be an object'
    );
  }
  if (typeof request !== 'function') {
    throw new MobileShellHostError(
      'mobile_shell_host_binding_invalid',
      'mobile shell host request must be a function'
    );
  }
  if (typeof now !== 'function') {
    throw new MobileShellHostError(
      'mobile_shell_host_binding_invalid',
      'mobile shell host now must be a function'
    );
  }
  if (cache !== undefined && !isObject(cache)) {
    throw new MobileShellHostError(
      'mobile_shell_host_binding_invalid',
      'mobile shell host cache must be an object'
    );
  }
  if (privateFiles !== undefined && !isObject(privateFiles)) {
    throw new MobileShellHostError(
      'mobile_shell_host_binding_invalid',
      'mobile shell host privateFiles must be an object'
    );
  }
  if (cache !== undefined && privateFiles !== undefined) {
    throw new MobileShellHostError(
      'mobile_shell_host_cache_ambiguous',
      'supply either an explicit cache or a privateFiles binding, not both'
    );
  }
  if (cache === undefined && privateFiles === undefined) {
    throw new MobileShellHostError(
      'mobile_shell_host_cache_required',
      'an M0 shell needs a cache: supply a cache port or a privateFiles binding'
    );
  }
  if (cacheLimits !== undefined && privateFiles === undefined) {
    throw new MobileShellHostError(
      'mobile_shell_host_binding_invalid',
      'cacheLimits only bound the cache built over privateFiles'
    );
  }

  let resolvedCache: MobileReadCachePort;
  if (privateFiles !== undefined) {
    resolvedCache = createMobilePrivateReadCache(privateFiles, cacheLimits);
  } else if (cache !== undefined) {
    resolvedCache = cache;
  } else {
    // Unreachable: the guard above already answered this shape.
    throw new MobileShellHostError(
      'mobile_shell_host_cache_required',
      'an M0 shell needs a cache: supply a cache port or a privateFiles binding'
    );
  }

  return Object.freeze({ environment, request, now, cache: resolvedCache });
}
