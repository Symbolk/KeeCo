#!/usr/bin/env node
import { trustedAliases } from '../../../scripts/trusted-aliases.mjs';
/**
 * iOS-owned prepare step (phase 4A): bundles the trusted-ABI host carrier
 * plus the SHARED trusted bundle from source into the closed artifact the
 * native KeeTrustedAbiEngine evaluates in JavaScriptCore:
 *
 *   node apps/mobile/ios/App/TrustedCarrier/build-carrier.mjs
 *   → apps/mobile/ios/App/Generated/keeco-trusted-carrier.js   (IIFE)
 *
 * The entry (keeco-trusted-carrier.ts) imports the shared owner's modules
 * — host/trusted-entries.ts (the real keecoTrusted bundle), the shared
 * reference host and the shared validators — so this artifact contains the
 * ACTUAL shared trusted engine, not a fixture. The graph rules below
 * mirror apps/mobile/scripts/build-trusted.mjs (same owner contract): no
 * Node builtins, no pg, no Cordis, pinned uuid present with its
 * browser-condition secure-random path, IIFE with no globalName wrapper,
 * platform browser, readable output. This script writes ONLY inside its
 * own output directory (App/Generated, git-ignored) and never touches the
 * Xcode project, dist-ui or any Capacitor-synced path.
 *
 * The Xcode App target references the generated file as a bundle resource,
 * so building WITHOUT running this prepare step fails loudly (a missing
 * input file) instead of silently shipping an absent trusted artifact.
 */
import { builtinModules } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url)); // .../ios/App/TrustedCarrier
const appDir = dirname(scriptDir); // .../ios/App
const mobileRoot = resolve(appDir, '..', '..'); // .../mobile
const repoRoot = dirname(dirname(mobileRoot));
const outDir = resolve(appDir, 'Generated');
const outFile = resolve(outDir, 'keeco-trusted-carrier.js');

const NODE_BUILTINS = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)]);

const rejectNodeBuiltins = {
  name: 'reject-node-builtins',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (NODE_BUILTINS.has(args.path)) {
        return {
          errors: [
            {
              text: `trusted carrier forbids the Node builtin '${args.path}' (imported by ${args.importer})`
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

// Same workspace aliases as the shared build (copied from
// apps/mobile/scripts/build-trusted.mjs at the adopted shared commit): the
// artifact must be built from the committed owner sources, reproducibly.
const ALIASES = {
  ...trustedAliases(repoRoot),
  '@keeco/contracts/mobile-native-bridge': resolve(
    repoRoot,
    'packages/contracts/src/mobile-native-bridge.ts'
  )
};

const result = await build({
  entryPoints: [resolve(scriptDir, 'keeco-trusted-carrier.ts')],
  bundle: true,
  format: 'iife',
  // No globalName: the entries assign their own globals (keecoTrusted by
  // the shared bundle, keecoCarrier by the carrier). A wrapper would
  // publish a namespace instead.
  target: 'es2022',
  platform: 'browser',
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
  console.error('trusted carrier graph verification FAILED:');
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}
if (!inputs.some((input) => REQUIRED_INPUT_PATTERN.test(input))) {
  console.error(
    'trusted carrier graph verification FAILED: pinned uuid package missing from the graph'
  );
  process.exit(1);
}
const output = result.outputFiles[0]?.text ?? '';
if (!output.includes('keecoTrusted') || !output.includes('keecoCarrier')) {
  console.error('trusted carrier graph verification FAILED: expected globals missing from output');
  process.exit(1);
}
if (!output.includes('getRandomValues')) {
  console.error(
    'trusted carrier graph verification FAILED: uuid secure-randomness path missing from output'
  );
  process.exit(1);
}

await mkdir(outDir, { recursive: true });
await writeFile(outFile, output, 'utf8');
console.log(`trusted carrier written: ${outFile}`);
console.log(
  `graph verified: ${inputs.length} modules, no Node builtins, no pg, no Cordis, uuid pinned (browser RNG)`
);
