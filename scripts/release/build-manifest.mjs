#!/usr/bin/env node
/**
 * Builds a desktop package manifest from one staging tree (A05, EC-08).
 *
 * Usage:
 *   node scripts/release/build-manifest.mjs \
 *     --root <staging-dir> --platform <darwin|win32|linux> --arch <arm64|x64> \
 *     --version <product-version> --out <manifest.json>
 *
 * The output path is required and must be outside the staging root: a manifest
 * written into the tree it describes could never verify its own digest.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { buildPackageManifest, serializeManifest } from './manifest.mjs';

const args = parseArgs(process.argv.slice(2));
for (const field of ['root', 'platform', 'arch', 'version', 'out']) {
  if (args[field] === null) {
    console.error(
      'usage: build-manifest.mjs --root <dir> --platform <p> --arch <a> --version <v> --out <file>'
    );
    process.exit(2);
  }
}

const root = resolve(args.root);
const out = resolve(args.out);
if (out === root || out.startsWith(`${root}/`)) {
  console.error('refusing: the manifest must not be written inside the staging tree it describes');
  process.exit(2);
}

const manifest = await buildPackageManifest(root, {
  platform: args.platform,
  arch: args.arch,
  version: args.version
});
await mkdir(dirname(out), { recursive: true });
await writeFile(out, serializeManifest(manifest));
console.log(
  JSON.stringify({
    out,
    packageDigest: manifest.packageDigest,
    files: manifest.files.length
  })
);

function parseArgs(argv) {
  const parsed = { root: null, platform: null, arch: null, version: null, out: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag.startsWith('--')) {
      const name = flag.slice(2);
      if (!(name in parsed)) {
        console.error(`unknown flag ${flag}`);
        process.exit(2);
      }
      parsed[name] = argv[index + 1] ?? null;
      index += 1;
    }
  }
  return parsed;
}
