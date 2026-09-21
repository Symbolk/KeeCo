// Scans the legacy tree for Go module manifests and main-package entry
// points, classifying each candidate by where it sits. File counts are never
// presented as production artifact counts: plugin mains, SDK examples,
// fixtures and local scratch copies are kept as candidates with their own
// category so nothing is silently dropped.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ScannedFile } from './fs-scan';
import type { RuntimeForm, ToolCategory } from './types';

export interface GoModuleInfo {
  /** Directory of the go.mod, relative to the source root ('' for root). */
  readonly dir: string;
  readonly modulePath: string;
  readonly digest: string;
}

export interface MainCandidate {
  /** Directory of the main package, relative to the source root. */
  readonly dir: string;
  readonly relativePath: string;
  readonly digest: string;
  readonly category: ToolCategory;
  /** Owning module path ('' when no go.mod found above the entry). */
  readonly modulePath: string;
  /** Another main candidate shares this directory basename elsewhere. */
  readonly basenameCollision: boolean;
}

export function loadGoModules(files: readonly ScannedFile[]): GoModuleInfo[] {
  const modules: GoModuleInfo[] = [];
  for (const file of files) {
    if (path.posix.basename(file.relativePath) !== 'go.mod') continue;
    const text = readFileSync(file.absolutePath, 'utf8');
    const modulePath = /^module\s+(\S+)/m.exec(text)?.[1] ?? 'unknown';
    const dir = path.posix.dirname(file.relativePath);
    modules.push({ dir: dir === '.' ? '' : dir, modulePath, digest: file.digest });
  }
  modules.sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
  return modules;
}

/** Is this .go file a `package main` entry point? */
export function isMainPackage(file: ScannedFile): boolean {
  const text = readFileSync(file.absolutePath, 'utf8');
  return /^package\s+main\b/m.test(text);
}

export function classifyToolDir(dir: string): ToolCategory {
  if (dir.startsWith('backend/cmd/')) return 'backend-command';
  if (dir.startsWith('.codex-docs-release/')) return 'release-snapshot';
  if (dir.startsWith('.local/')) return 'local-scratch';
  if (dir.startsWith('backend/') && (dir.includes('/testdata/') || dir.includes('/fixture')))
    return 'fixture';
  if (dir.includes('/testdata/') || dir.endsWith('/fixture')) return 'fixture';
  if (dir.startsWith('plugins/builtin/')) return 'builtin-plugin';
  if (dir.startsWith('plugins/tools/')) return 'plugin-tool-cli';
  if (dir.startsWith('plugins/sdk/')) return 'sdk-example';
  if (dir.startsWith('backend/.local/')) return 'local-scratch';
  return 'other-main';
}

/**
 * Runtime form is a scan-layer guess from the cmd name and location; the
 * human ledger layer may correct it (and did for agentdataize and
 * package-conformance, which are one-shot CLIs, not resident workers).
 */
export function guessRuntimeForm(dir: string, category: ToolCategory): RuntimeForm {
  if (category === 'builtin-plugin') return 'plugin-process';
  if (category === 'sdk-example') return 'example';
  if (category === 'fixture' || category === 'local-scratch' || category === 'release-snapshot') {
    return 'one-shot-cli';
  }
  const name = path.posix.basename(dir);
  if (
    name === 'tlaic-api' ||
    name === 'tlaic-gateway' ||
    name === 'tlaic-plugin-host' ||
    name === 'tlaic-build-plane'
  ) {
    return 'long-running-service';
  }
  if (
    name === 'tlaic-package-conformance' ||
    name === 'gateway-conformance-audit' ||
    name.includes('conformance')
  ) {
    return 'check-cli';
  }
  return 'one-shot-cli';
}

export function scanMainCandidates(
  files: readonly ScannedFile[],
  modules: readonly GoModuleInfo[]
): MainCandidate[] {
  interface RawCandidate {
    readonly dir: string;
    readonly relativePath: string;
    readonly digest: string;
  }
  const raw: RawCandidate[] = [];
  for (const file of files) {
    // Basename equality, not a suffix match: scratch files like
    // diagnose-main.go must not become tool candidates.
    if (path.posix.basename(file.relativePath) !== 'main.go') continue;
    if (!isMainPackage(file)) continue;
    const dir = path.posix.dirname(file.relativePath);
    raw.push({ dir, relativePath: file.relativePath, digest: file.digest });
  }
  // Basename collisions: same directory name under different modules.
  const byBasename = new Map<string, number>();
  for (const candidate of raw) {
    const base = path.posix.basename(candidate.dir);
    byBasename.set(base, (byBasename.get(base) ?? 0) + 1);
  }
  const candidates: MainCandidate[] = raw.map((candidate) => ({
    dir: candidate.dir,
    relativePath: candidate.relativePath,
    digest: candidate.digest,
    category: classifyToolDir(candidate.dir),
    modulePath: owningModule(candidate.dir, modules),
    basenameCollision: (byBasename.get(path.posix.basename(candidate.dir)) ?? 0) > 1
  }));
  candidates.sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
  return candidates;
}

/** Deepest go.mod whose directory is an ancestor of (or equal to) dir. */
function owningModule(dir: string, modules: readonly GoModuleInfo[]): string {
  let best: GoModuleInfo | null = null;
  for (const module of modules) {
    const prefix = module.dir === '' ? '' : `${module.dir}/`;
    if (dir === module.dir || dir.startsWith(prefix)) {
      if (best === null || module.dir.length > best.dir.length) best = module;
    }
  }
  return best?.modulePath ?? '';
}
