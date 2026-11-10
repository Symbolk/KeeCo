#!/usr/bin/env node
/**
 * Reproducible bundle-closure verification for the portable local-identity
 * seam (mobile shared-portability slice, 2026-10-22).
 *
 * Bundles `apps/mobile/host/local-identity.ts` with esbuild's real module
 * graph (not text claims), aliasing the workspace specifiers to their
 * TypeScript sources so the check runs against what is committed, not a
 * possibly stale dist. The bundle FAILS when the closure pulls in:
 *
 *   - any Node builtin — an `onResolve` guard consults Node's own
 *     `builtinModules` set and rejects every `node:` prefixed AND bare
 *     builtin specifier BEFORE resolution, so neither esbuild's platform
 *     helpers nor an installed polyfill answering under a builtin name can
 *     satisfy the import (this script itself runs on Node and uses Node
 *     builtins for the check; the BUNDLE stays platform-neutral);
 *   - `pg` or Cordis, under any resolved spelling (workspace source,
 *     workspace dist, node_modules) — checked over the metafile inputs;
 *   - a missing secure-randomness path: the pinned `uuid` package must be in
 *     the resolved graph and `crypto.getRandomValues` in the output — the
 *     UUIDv7 entity ids this bundle mints in the trusted context must never
 *     fall back to weaker randomness, and the UI never gains an id-minting
 *     surface through this bundle.
 *
 * The aliases point at the actual owner modules and there are no shims and
 * no empty stubs; the onResolve plugin's only behavior is REJECTION (it
 * never substitutes a module). This verifies SOURCE portability only — it
 * does not execute the bundle on a native runtime. Exit 0 = verified.
 */
import { builtinModules } from 'node:module';
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobileRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(dirname(mobileRoot));

/** Every specifier Node itself treats as a builtin, both spellings. */
const NODE_BUILTINS = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)]);

/** Rejects Node builtins before resolution — rejection only, never a shim. */
const rejectNodeBuiltins = {
  name: 'reject-node-builtins',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (NODE_BUILTINS.has(args.path)) {
        return {
          errors: [
            {
              text: `identity closure forbids the Node builtin '${args.path}' (imported by ${args.importer})`
            }
          ]
        };
      }
      return null;
    });
  }
};

// Graph checks run over the RESOLVED input paths esbuild actually followed —
// workspace source (packages/…), workspace dist (…/dist/…) and node_modules
// alike — so a forbidden dependency cannot slip in under any of those
// spellings.
const FORBIDDEN_INPUT_PATTERNS = [
  { pattern: /(^|\/)node_modules\/pg\//u, label: 'pg (PostgreSQL client)' },
  {
    pattern: /(^|\/)packages\/cordis(\/|$)/u,
    label: 'the workspace Cordis package (packages/cordis)'
  },
  { pattern: /node_modules\/(@keeco\/)?cordis[^/]*\//u, label: 'a Cordis package' },
  // Defensive backstop for the onResolve guard above: if a builtin ever
  // slipped past resolution under its own name, its input path still names
  // it and is refused here rather than trusted.
  { pattern: /(^|\/)node:/u, label: 'a Node builtin import (node:)' },
  {
    pattern:
      /node_modules\/(node-)?(fs|path|os|util|crypto|worker_threads|child_process|http|https|net|stream|buffer|events|url|zlib)[^/]*\//u,
    label: 'a Node builtin-named module'
  }
];

// The bundle must select the pinned `uuid` package (secure randomness via
// crypto.getRandomValues) — asserting the resolved uuid build is in the graph
// makes that selection verifiable instead of assumed.
const REQUIRED_INPUT_PATTERN = /node_modules\/uuid\//u;

const ALIASES = {
  '@keeco/identity/portable': resolve(repoRoot, 'packages/identity/src/portable.ts'),
  '@keeco/storage/driver': resolve(repoRoot, 'packages/storage/src/driver.ts'),
  '@keeco/ids': resolve(repoRoot, 'packages/ids/src/index.ts')
};

const entryPoint = resolve(mobileRoot, 'host/local-identity.ts');

try {
  const result = await build({
    entryPoints: [entryPoint],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    write: false,
    metafile: true,
    logLevel: 'silent',
    alias: ALIASES,
    plugins: [rejectNodeBuiltins]
  });

  const inputs = Object.keys(result.metafile.inputs);
  const violations = [];
  for (const { pattern, label } of FORBIDDEN_INPUT_PATTERNS) {
    const offender = inputs.find((input) => pattern.test(input));
    if (offender) violations.push(`${label} entered the closure via ${offender}`);
  }
  if (violations.length > 0) {
    console.error('identity closure verification FAILED:');
    for (const violation of violations) console.error(`  - ${violation}`);
    process.exit(1);
  }

  const output = result.outputFiles[0]?.text ?? '';
  if (!inputs.some((input) => REQUIRED_INPUT_PATTERN.test(input))) {
    console.error(
      'identity closure verification FAILED: the pinned uuid package did not enter the graph — entity id minting would not use its secure-randomness implementation'
    );
    process.exit(1);
  }
  if (!output.includes('getRandomValues')) {
    console.error(
      "identity closure verification FAILED: the bundle does not contain uuid's crypto.getRandomValues path — entity id minting would not use secure randomness"
    );
    process.exit(1);
  }

  const moduleCount = inputs.length;
  console.log(
    `identity closure verified: ${moduleCount} modules, no Node builtins, no pg, no Cordis`
  );
  console.log(
    'host facilities this bundle requires (see apps/mobile/LOCAL-IDENTITY-PORTABILITY.md):'
  );
  console.log('  - crypto.getRandomValues (uuid v7 entity ids — trusted context only)');
  console.log('  - IdentityCryptoPort: sha256Hex + 32-byte base64url randomness (native bridge)');
  console.log('  - synchronous SQLite driver bound through SqliteDriverPort (native bridge)');
  console.log('  - ES2022 Promise / async functions (host event loop)');
} catch (error) {
  console.error('identity closure verification FAILED (bundle build error):');
  console.error(error?.message ?? error);
  process.exit(1);
}
