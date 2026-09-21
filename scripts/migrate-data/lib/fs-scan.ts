// Bounded, explicit-root filesystem walking for the read-only legacy source.
//
// Hard rules enforced here:
// - the source root must be passed explicitly and is checked against a
//   dangerous-root list (/, /Users, $HOME itself, system dirs, our own cwd,
//   the output directory or anything containing/contained-by it);
// - all containment checks compare REAL paths (symlinks resolved through the
//   deepest existing ancestor), so path aliases cannot bypass source/output
//   isolation;
// - only *.go, go.mod and migration *.sql files are ever walked (plus
//   explicitly targeted compose/example-config reads, which refuse to follow
//   symlinks escaping the source root); configs, secrets and volumes are
//   never opened;
// - traversal order is fully deterministic (segment-sorted) so repeated scans
//   of an unchanged tree are byte-identical.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';

export const SKIP_DIRS = new Set(['.git', 'node_modules']);

/** Extensions/basenames the walkers are allowed to open. */
export function isReadableSource(relativePath: string): boolean {
  const base = path.posix.basename(relativePath);
  if (base === 'go.mod') return true;
  if (base.endsWith('.go')) return true;
  // SQL is read ONLY inside a directory literally named `migrations` (any
  // migration set — production, snapshots, plugin databases). Data dumps and
  // incidental .sql anywhere else are never opened. Keep this rule in sync
  // with migration-scan's isMigrationSql sequencing filter.
  if (base.endsWith('.sql')) {
    const dir = path.posix.dirname(relativePath);
    return path.posix.basename(dir) === 'migrations';
  }
  return false;
}

export interface ScannedFile {
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly byteSize: number;
  readonly digest: string;
}

export function sha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

export class UnsafeRootError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeRootError';
  }
}

const DANGEROUS_ROOTS = new Set([
  '/',
  '/Users',
  '/home',
  '/var',
  '/etc',
  '/usr',
  '/opt',
  '/bin',
  '/sbin',
  '/System',
  '/Library',
  '/private',
  '/tmp'
]);

/**
 * Canonicalizes a path through real paths: the deepest existing ancestor is
 * fully symlink-resolved and the non-existing remainder is appended. This is
 * what containment checks compare, so aliases cannot smuggle a path across
 * the source/output boundary.
 */
export function realpathish(input: string): string {
  const absolute = path.resolve(input);
  const tail: string[] = [];
  let current = absolute;
  for (;;) {
    // statSync returns undefined (not null) for a missing entry on Node >=20.
    const stat = statSync(current, { throwIfNoEntry: false });
    if (stat) {
      try {
        const real = realpathSync(current);
        return tail.length === 0 ? real : path.join(real, ...tail);
      } catch {
        return tail.length === 0 ? absolute : path.join(absolute);
      }
    }
    const parent = path.dirname(current);
    if (parent === current) return absolute;
    tail.unshift(path.basename(current));
    current = parent;
  }
}

/** True when child is inside parent (or equal, when orEqual). */
function isWithin(parent: string, child: string, orEqual = false): boolean {
  if (child === parent) return orEqual;
  return child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
}

function isDangerousRoot(candidate: string): boolean {
  if (DANGEROUS_ROOTS.has(candidate)) return true;
  return DANGEROUS_ROOTS.has(candidate + '/');
}

/**
 * Validates an explicitly passed source root. Throws UnsafeRootError (never
 * silently guesses another root) when the value is dangerous or unusable.
 * Both the lexical path and its real-path form are checked.
 */
export function assertSafeSourceRoot(sourceRoot: string, outRoot: string): string {
  const lexical = path.resolve(sourceRoot);
  const real = realpathish(sourceRoot);
  const stat = statSync(real, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) {
    throw new UnsafeRootError(`source root is not an existing directory: ${sourceRoot}`);
  }
  const home = process.env['HOME'] === undefined ? null : realpathish(process.env['HOME']);
  const cwd = realpathish(process.cwd());
  for (const candidate of new Set([lexical, real])) {
    if (isDangerousRoot(candidate)) {
      throw new UnsafeRootError(`refusing dangerous source root: ${candidate}`);
    }
    if (home !== null && candidate === home) {
      throw new UnsafeRootError(`refusing $HOME as source root: ${candidate}`);
    }
    if (candidate === cwd) {
      throw new UnsafeRootError('refusing the current KeeCo checkout as source root');
    }
  }
  const outReal = realpathish(outRoot);
  if (isWithin(real, outReal, true)) {
    throw new UnsafeRootError(
      `source root must not contain the output directory (real path ${outReal})`
    );
  }
  if (isWithin(outReal, real)) {
    throw new UnsafeRootError(
      `source root must not live inside the output directory (real path ${outReal})`
    );
  }
  return real;
}

/**
 * Validates an output directory on both lexical and real-path forms. The
 * directory may not exist yet (the scan CLI creates it); its nearest existing
 * ancestor's real path is used for containment, so an alias cannot place the
 * output inside the source tree.
 */
export function assertSafeOutRoot(outRoot: string, sourceRoot: string): string {
  const lexical = path.resolve(outRoot);
  const real = realpathish(outRoot);
  const home = process.env['HOME'] === undefined ? null : realpathish(process.env['HOME']);
  for (const candidate of new Set([lexical, real])) {
    if (isDangerousRoot(candidate) || candidate === path.parse(candidate).root) {
      throw new UnsafeRootError(`refusing dangerous output root: ${candidate}`);
    }
    if (home !== null && candidate === home) {
      throw new UnsafeRootError(`refusing $HOME as output root: ${candidate}`);
    }
  }
  const sourceReal = realpathish(sourceRoot);
  if (isWithin(sourceReal, real, true)) {
    throw new UnsafeRootError(
      `output directory must not live inside the source root (real path ${sourceReal})`
    );
  }
  if (isWithin(real, sourceReal)) {
    throw new UnsafeRootError(
      `output directory must not contain the source root (real path ${sourceReal})`
    );
  }
  return real;
}

function listSorted(dir: string): Dirent[] {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => {
    if (a.name < b.name) return -1;
    if (a.name > b.name) return 1;
    return 0;
  });
}

export interface WalkOptions {
  /** Only files whose relative path satisfies this predicate are read. */
  readonly filter: (relativePath: string) => boolean;
}

/**
 * Depth-first, segment-sorted walk. Reads and digests every matching file.
 * Hidden directories are walked too (they are classified, not skipped) —
 * silently omitting scratch copies would fake the production count. Directory
 * symlinks are not followed (Dirent reports them as non-directories), which
 * keeps traversal bounded to the given root.
 */
export function walkFiles(root: string, options: WalkOptions): ScannedFile[] {
  const files: ScannedFile[] = [];
  const visit = (absoluteDir: string, relativeDir: string): void => {
    for (const entry of listSorted(absoluteDir)) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        visit(
          path.join(absoluteDir, entry.name),
          relativeDir ? `${relativeDir}/${entry.name}` : entry.name
        );
        continue;
      }
      if (!entry.isFile()) continue;
      const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (!options.filter(relativePath)) continue;
      const absolutePath = path.join(absoluteDir, entry.name);
      const content = readFileSync(absolutePath);
      files.push({
        relativePath,
        absolutePath,
        byteSize: content.byteLength,
        digest: sha256(content)
      });
    }
  };
  visit(root, '');
  return files;
}

/**
 * Reads one explicitly targeted file (compose volumes, example config). The
 * resolved file must exist, stay lexically inside the root, and its REAL path
 * must stay inside the root's real path — a symlink trying to escape the
 * source root is refused, not followed.
 */
export function readTargetedFile(root: string, relativePath: string): ScannedFile | null {
  const rootReal = realpathish(root);
  const absolutePath = path.resolve(root, relativePath);
  const lexicalRoot = path.resolve(root);
  if (!isWithin(lexicalRoot, absolutePath, true)) return null;
  const stat = statSync(absolutePath, { throwIfNoEntry: false });
  if (!stat?.isFile()) return null;
  let realPath: string;
  try {
    realPath = realpathSync(absolutePath);
  } catch {
    return null;
  }
  if (!isWithin(rootReal, realPath, true)) {
    throw new UnsafeRootError(
      `targeted read refuses a symlink escaping the source root: ${relativePath} -> ${realPath}`
    );
  }
  const content = readFileSync(absolutePath);
  return {
    relativePath,
    absolutePath,
    byteSize: content.byteLength,
    digest: sha256(content)
  };
}
