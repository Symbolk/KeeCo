import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * H02 pre-flight (A05): the personal-local release package's dependency
 * closure, and the verifier that judges a staged artifact.
 *
 * Scope honesty: the packaged run — the bundled Node resolving `local-entry.js`
 * inside `staging/backend`, and `npm ls --omit=dev` over that copy — needs
 * A01's staging output and stays `manual` in the matrix. This suite proves the
 * parts that do not need it:
 *
 * 1. the BUILT backend entry's direct imports all resolve from the workspace
 *    install layout, and every runtime package is a production dependency of
 *    `apps/api` (a dev-only or host package reachable from the shipped entry
 *    would be a packaging defect);
 * 2. `verify-package.mjs` fails or blocks honestly against synthetic staged
 *    trees — a missing personal-local entry, a literal masterKey, and a
 *    `blocked` signature/update channel that never turns into `pass`.
 *
 * Run after `build:server`: `npm test -- tests/personal-local-package.test.ts`.
 */

const root = resolvePath(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'apps/api/dist/local-entry.js');
const verifier = join(root, 'apps/desktop/scripts/verify-package.mjs');

/** Host or development tooling that must never ship inside the backend. */
const HOST_ONLY = new Set([
  'electron',
  'electron-builder',
  'vitest',
  'playwright',
  '@playwright/test'
]);

/** Static ESM specifiers of a compiled module (no dynamic non-literal imports). */
function staticSpecifiers(source: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/gu,
    /\bimport\s+['"]([^'"]+)['"]/gu,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/gu
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier !== undefined) found.add(specifier);
    }
  }
  return [...found];
}

function packageName(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? `${parts[0]}/${parts[1] ?? ''}` : (parts[0] ?? specifier);
}

function installedPackageFile(name: string): string | null {
  for (const candidate of [
    join(root, 'apps/api/node_modules', name, 'package.json'),
    join(root, 'node_modules', name, 'package.json')
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

describe.skipIf(!existsSync(entry))('H02: built personal-local entry closure', () => {
  it('resolves every direct import from the workspace install layout', async () => {
    const specifiers = staticSpecifiers(await readFile(entry, 'utf8'));
    // A shrunken entry is a different artifact than the one H02 judges.
    expect(specifiers.length).toBeGreaterThan(15);
    const unresolved: string[] = [];
    for (const specifier of specifiers) {
      if (specifier.startsWith('node:')) continue;
      if (specifier.startsWith('.')) {
        if (!existsSync(resolvePath(dirname(entry), specifier))) unresolved.push(specifier);
        continue;
      }
      const name = packageName(specifier);
      if (installedPackageFile(name) === null) unresolved.push(specifier);
    }
    expect(unresolved).toEqual([]);
  });

  it('declares every runtime package as a production dependency', async () => {
    const specifiers = staticSpecifiers(await readFile(entry, 'utf8'));
    const manifest = JSON.parse(await readFile(join(root, 'apps/api/package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const names = [
      ...new Set(
        specifiers
          .filter((specifier) => !specifier.startsWith('.') && !specifier.startsWith('node:'))
          .map(packageName)
      )
    ];
    expect(names.length).toBeGreaterThan(5);
    expect(names.filter((name) => manifest.dependencies?.[name] === undefined)).toEqual([]);
    // A host/dev package in the shipped closure would be staged into the
    // release: the packaged backend never needs Electron or a test runner.
    expect(names.filter((name) => HOST_ONLY.has(name))).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* verify-package.mjs against synthetic staged trees                          */
/* -------------------------------------------------------------------------- */

interface FixtureOptions {
  /** `local-entry` (correct), `index-only` (PG ingress), `none` (missing). */
  readonly backend?: 'local-entry' | 'index-only' | 'none';
  /** Replace the compliant config template. */
  readonly config?: string;
}

// Mirrors `apps/desktop/resources/config.desktop.yaml`: the product host opts
// into the A2 Session slice through `personal.admissionRuns` (A01 Finding F);
// a staged template without it silently degrades the packaged backend to A1.
const COMPLIANT_CONFIG = [
  'server:',
  '  host: 127.0.0.1',
  '  port: {{port}}',
  'identity:',
  '  mode: local-default',
  'personal:',
  '  dataRoot: /tmp/keeco-staging-root',
  '  admissionRuns: true',
  ''
].join('\n');

async function stagedFixture(options: FixtureOptions = {}): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-package-'));
  try {
    // The verifier checks the BUNDLED runtime; point that binary at the Node
    // running this suite so the v24 gate and the SQLite drill are real.
    const binDir = join(directory, 'node', 'bin');
    await mkdir(binDir, { recursive: true });
    const shim = join(binDir, 'node');
    await writeFile(shim, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} "$@"\n`);
    await chmod(shim, 0o755);

    const backend = options.backend ?? 'local-entry';
    if (backend !== 'none') {
      const dist = join(directory, 'backend', 'apps', 'api', 'dist');
      await mkdir(dist, { recursive: true });
      await writeFile(join(dist, backend === 'local-entry' ? 'local-entry.js' : 'index.js'), '');
    }
    await mkdir(join(directory, 'backend', 'migrations'), { recursive: true });
    await writeFile(join(directory, 'backend', 'migrations', '0001_init.sql'), '');
    const fastify = join(directory, 'backend', 'node_modules', 'fastify');
    await mkdir(fastify, { recursive: true });
    await writeFile(join(fastify, 'package.json'), '{}');
    await mkdir(join(directory, 'dist', 'client'), { recursive: true });
    await writeFile(
      join(directory, 'dist', 'client', 'index.html'),
      '<!doctype html><script type="module" src="/assets/app.js"></script>'
    );
    const docs = join(directory, 'dist', 'documentation');
    await mkdir(join(docs, 'app'), { recursive: true });
    await writeFile(join(docs, 'app.html'), '<h1>Help</h1>');
    await writeFile(join(docs, 'app/changelog.html'), '<h1>Changelog</h1>');
    await writeFile(join(directory, 'config.desktop.yaml'), options.config ?? COMPLIANT_CONFIG);
    return directory;
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

function runVerifier(resources: string, extra: readonly string[] = []) {
  const result = spawnSync(process.execPath, [verifier, '--resources', resources, ...extra], {
    encoding: 'utf8',
    timeout: 90_000
  });
  return {
    status: result.status,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`
  };
}

/** `verify-package.mjs` prints one line per check, then the JSON report. */
function checkLine(output: string, id: string): string {
  const line = output
    .split('\n')
    .find((candidate) =>
      new RegExp(`^(PASS|FAIL|BLOCKED|NOT_APPLICABLE)\\s+${id}:`, 'u').test(candidate)
    );
  return line ?? '';
}

const canRunShim =
  process.platform !== 'win32' && /^v24\./u.test(process.version) && existsSync(verifier);

describe.skipIf(!canRunShim)('H02: verify-package.mjs reports a staged artifact honestly', () => {
  it('passes every in-tree check and keeps signature/update blocked, never passed', async () => {
    const directory = await stagedFixture();
    try {
      const run = runVerifier(directory);
      // Without --strict, blocked checks do not fail the verifier.
      expect(run.status).toBe(0);
      expect(checkLine(run.output, 'bundled-node')).toContain('PASS');
      expect(checkLine(run.output, 'node-sqlite')).toContain('PASS');
      expect(checkLine(run.output, 'backend-entry')).toContain('local-entry.js');
      expect(checkLine(run.output, 'migrations')).toContain('PASS');
      expect(checkLine(run.output, 'backend-dependencies')).toContain('PASS');
      expect(checkLine(run.output, 'client')).toContain('PASS');
      expect(checkLine(run.output, 'documentation-app/changelog.html')).toContain('PASS');
      expect(checkLine(run.output, 'config-template')).toContain('PASS');
      // No certificate or signed feed exists here: both must stay blocked.
      expect(checkLine(run.output, 'signature')).toContain('BLOCKED');
      expect(checkLine(run.output, 'update-channel')).toContain('BLOCKED');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('fails a strict run while anything is blocked', async () => {
    const directory = await stagedFixture();
    try {
      expect(runVerifier(directory, ['--strict']).status).toBe(1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses a package that only carries the PostgreSQL ingress', async () => {
    const directory = await stagedFixture({ backend: 'index-only' });
    try {
      const run = runVerifier(directory);
      expect(run.status).toBe(1);
      expect(checkLine(run.output, 'backend-entry')).toContain('FAIL');
      expect(run.output).toContain('cannot serve a personal config');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('refuses a missing entry and an embedded key', async () => {
    const missing = await stagedFixture({ backend: 'none' });
    try {
      expect(runVerifier(missing).status).toBe(1);
    } finally {
      await rm(missing, { recursive: true, force: true });
    }
    const keyed = await stagedFixture({
      config: `${COMPLIANT_CONFIG}security:\n  masterKey: literal-secret\n  allowDevFallback: true\n`
    });
    try {
      const run = runVerifier(keyed);
      expect(run.status).toBe(1);
      expect(checkLine(run.output, 'config-template')).toContain('FAIL');
      expect(run.output).toContain('literal masterKey');
      expect(run.output).toContain('dev key fallback');
    } finally {
      await rm(keyed, { recursive: true, force: true });
    }
    // A packaged template that drops the A2 opt-in is a packaging defect:
    // the host would boot A1-only with every execution capability blocked.
    const a1Only = await stagedFixture({
      config: COMPLIANT_CONFIG.replace('admissionRuns: true', 'admissionRuns: false')
    });
    try {
      const run = runVerifier(a1Only);
      expect(run.status).toBe(1);
      expect(checkLine(run.output, 'config-template')).toContain('FAIL');
      expect(run.output).toContain('A2 admission opt-in missing');
    } finally {
      await rm(a1Only, { recursive: true, force: true });
    }
  });
});
