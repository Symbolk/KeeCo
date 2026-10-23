#!/usr/bin/env node
/**
 * Builds the CLOSED trusted bundle (phase 3; ABI in
 * apps/mobile/TRUSTED-ABI.md) and verifies its module graph in the same
 * step, so a reproducible command produces both the artifact and its
 * portability proof:
 *
 *   node apps/mobile/scripts/build-trusted.mjs
 *   → apps/mobile/dist-trusted/trusted-identity.js   (IIFE)
 *
 * Global shape: the ENTRY ITSELF assigns `globalThis.keecoTrusted` — the
 * bundle's single top-level side effect. The build therefore sets NO
 * globalName wrapper (esbuild's default-export wrapper would publish
 * `{ default: … }`, a namespace, not the bundle). The runtime proof of the
 * global's shape is the bare-VM test, which evaluates THIS artifact and
 * asserts `keecoTrusted.abiVersion`; the build only checks the module graph.
 *
 * Graph rules (enforced, not claimed):
 *   - workspace specifiers alias to the committed owner sources;
 *   - an onResolve guard rejects every Node builtin (node: prefixed and bare,
 *     per Node's own builtinModules set) BEFORE resolution — rejection only,
 *     no shims, no externals (unresolved imports fail the build);
 *   - `platform: 'browser'` so `uuid` resolves its browser condition and
 *     reads the realm's `crypto.getRandomValues` (installed from the native
 *     facility at initialize) instead of node:crypto;
 *   - the metafile must contain no `pg`, no Cordis (workspace or
 *     node_modules spelling), and must contain the pinned `uuid` package.
 *
 * dist-trusted is NOT a webDir and must never be copied into the UI build.
 * This script itself runs on Node; the bundle stays platform-neutral.
 */
import { builtinModules } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobileRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(dirname(mobileRoot));
const outDir = resolve(mobileRoot, 'dist-trusted');
const outFile = resolve(outDir, 'trusted-identity.js');

const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`)
]);

const rejectNodeBuiltins = {
  name: 'reject-node-builtins',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (NODE_BUILTINS.has(args.path)) {
        return {
          errors: [
            {
              text: `trusted bundle forbids the Node builtin '${args.path}' (imported by ${args.importer})`
            }
          ]
        };
      }
      return null;
    });
  }
};

const FORBIDDEN_INPUT_PATTERNS = [
  { pattern: /(^|\/)node_modules\/pg\//u, label: 'pg (PostgreSQL client)' },
  { pattern: /(^|\/)packages\/cordis(\/|$)/u, label: 'the workspace Cordis package' },
  { pattern: /node_modules\/(@keeco\/)?cordis[^/]*\//u, label: 'a Cordis package' },
  { pattern: /(^|\/)node:/u, label: 'a Node builtin import (node:)' }
];

const REQUIRED_INPUT_PATTERN = /node_modules\/uuid\//u;

const ALIASES = {
  '@keeco/identity/portable': resolve(repoRoot, 'packages/identity/src/portable.ts'),
  '@keeco/storage/driver': resolve(repoRoot, 'packages/storage/src/driver.ts'),
  '@keeco/ids': resolve(repoRoot, 'packages/ids/src/index.ts'),
  // Phase 5b durable conversation slice: the SAME owner sources, aliased so
  // the bundle never depends on a stale dist build.
  '@keeco/agent-runtime/portable': resolve(repoRoot, 'packages/agent-runtime/src/portable.ts'),
  '@keeco/agent-protocol/platform-facilities': resolve(
    repoRoot,
    'packages/agent-protocol/src/platform-facilities.ts'
  ),
  '@keeco/agent-protocol/tool-media': resolve(repoRoot, 'packages/agent-protocol/src/tool-media.ts'),
  // agent-runtime's context-evidence re-export uses this subpath (NOT the
  // full barrel, which installs the Node platform facilities); pinned to src
  // like every other workspace specifier the bundle reaches.
  '@keeco/agent-protocol/context-evidence': resolve(
    repoRoot,
    'packages/agent-protocol/src/context-evidence.ts'
  ),
  '@keeco/session/portable': resolve(
    repoRoot,
    'packages/plugins/src/builtin/sessions/service/src/portable.ts'
  ),
  '@keeco/model-gateway/portable': resolve(repoRoot, 'packages/model-gateway/src/portable.ts'),
  // The service closure's remaining workspace specifiers, also pinned to src:
  // the pure protocol registry (deep import, NOT the adapter barrel) and the
  // portable contracts/secrets subpaths (workspace exports otherwise resolve
  // to possibly-stale dist builds). The registry specifier is the EXTENSION-
  // LESS subpath the package's "./*" exports map actually defines ("./*" →
  // "./dist/*.js"; a ".js"-suffixed subpath would look for catalog.js.js).
  '@keeco/model-adapters/providers/catalog': resolve(
    repoRoot,
    'packages/model-adapters/src/providers/catalog.ts'
  ),
  '@keeco/contracts/sha256': resolve(repoRoot, 'packages/contracts/src/sha256.ts'),
  '@keeco/contracts/json-domain': resolve(repoRoot, 'packages/contracts/src/json-domain.ts'),
  '@keeco/contracts/utf8': resolve(repoRoot, 'packages/contracts/src/utf8.ts'),
  '@keeco/secrets/portable': resolve(repoRoot, 'packages/secrets/src/portable.ts')
};

const result = await build({
  entryPoints: [resolve(mobileRoot, 'host/trusted-entries.ts')],
  bundle: true,
  format: 'iife',
  // No globalName: the entry assigns globalThis.keecoTrusted itself (see
  // header). A globalName wrapper would publish a namespace object.
  target: 'es2022',
  platform: 'browser',
  // Readable on purpose: the bundle is auditable native-side input, and
  // minification buys nothing in a private trusted context.
  minify: false,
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
  console.error('trusted bundle graph verification FAILED:');
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}
if (!inputs.some((input) => REQUIRED_INPUT_PATTERN.test(input))) {
  console.error('trusted bundle graph verification FAILED: pinned uuid package missing from the graph');
  process.exit(1);
}
const output = result.outputFiles[0]?.text ?? '';
if (!output.includes('getRandomValues')) {
  console.error('trusted bundle graph verification FAILED: uuid secure-randomness path missing from output');
  process.exit(1);
}

await mkdir(outDir, { recursive: true });
await writeFile(outFile, output, 'utf8');
console.log(`trusted bundle written: ${outFile}`);
console.log(`graph verified: ${inputs.length} modules, no Node builtins, no pg, no Cordis, uuid pinned (browser RNG)`);
