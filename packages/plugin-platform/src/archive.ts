import { PluginPlatformError } from './types.js';

/**
 * Bundle archive entry validation (P10): the path-safety predicate applied
 * before any archive content is materialized. Mirrors the legacy rules —
 * every entry must be a clean relative POSIX path; traversal, absolute
 * paths, backslashes, NULs, drive letters and case-insensitive duplicates
 * are all rejected. Symlink/hardlink entry *types* must be rejected by the
 * archive reader before names reach this function; byte limits are enforced
 * by the caller streaming into P13 artifact storage.
 */

const FORBIDDEN_SEGMENT = /^\.$|^\.\.$/;
const MAX_ENTRIES = 10_000;
const MAX_NAME_LENGTH = 512;

export function validateArchiveEntries(names: readonly string[]): void {
  if (names.length > MAX_ENTRIES) {
    throw new PluginPlatformError(
      'plugin_conflict',
      `archive has ${names.length} entries; limit is ${MAX_ENTRIES}`
    );
  }
  const seen = new Map<string, string>(); // lowercase → original
  for (const name of names) {
    if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
      throw new PluginPlatformError('plugin_conflict', 'archive entry name length out of bounds');
    }
    if (
      name.startsWith('/') ||
      name.includes('\\') ||
      name.includes('\0') ||
      /^[A-Za-z]:/.test(name)
    ) {
      throw new PluginPlatformError(
        'plugin_conflict',
        `archive entry ${JSON.stringify(name)} is not a clean relative POSIX path`
      );
    }
    const segments = name.split('/');
    if (segments.some((segment) => segment.length === 0 || FORBIDDEN_SEGMENT.test(segment))) {
      throw new PluginPlatformError(
        'plugin_conflict',
        `archive entry ${JSON.stringify(name)} contains traversal or empty segments`
      );
    }
    const folded = name.toLowerCase();
    const prior = seen.get(folded);
    if (prior !== undefined && prior !== name) {
      throw new PluginPlatformError(
        'plugin_conflict',
        `archive entries ${JSON.stringify(prior)} and ${JSON.stringify(name)} differ only by case`
      );
    }
    if (prior === undefined) seen.set(folded, name);
  }
}
