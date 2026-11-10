#!/usr/bin/env node
/**
 * Verifies a signed desktop package manifest (A05, EC-08).
 *
 * Usage:
 *   node scripts/release/verify-manifest.mjs \
 *     --manifest <manifest.json> --signature <manifest.sig> \
 *     --public-key <pinned.pem> [--root <staging-dir>]
 *
 * Exit codes: 0 = signature valid (and, with --root, contents match);
 * 1 = any refusal; 2 = usage error. A refusal is a typed JSON verdict on
 * stdout — `blocked` is never reported as a pass.
 */

import { readFile } from 'node:fs/promises';

import { parseManifest, verifyManifestAgainstRoot, verifyManifestSignature } from './manifest.mjs';

const args = parseArgs(process.argv.slice(2));
if (args.manifest === null || args.signature === null || args['public-key'] === null) {
  console.error(
    'usage: verify-manifest.mjs --manifest <file> --signature <file> --public-key <pem> [--root <dir>]'
  );
  process.exit(2);
}

const manifestBytes = await readFile(args.manifest, 'utf8').catch(() => null);
const signature = await readFile(args.signature, 'utf8').catch(() => null);
const publicKey = await readFile(args['public-key'], 'utf8').catch(() => null);

if (manifestBytes === null || signature === null || publicKey === null) {
  console.log(
    JSON.stringify({
      ok: false,
      reason: 'update_channel_not_configured',
      detail: 'manifest, signature and pinned public key must all exist'
    })
  );
  process.exit(1);
}

const verdict = verifyManifestSignature(manifestBytes, signature, publicKey);
if (!verdict.ok) {
  console.log(JSON.stringify(verdict));
  process.exit(1);
}

let manifest;
try {
  manifest = parseManifest(manifestBytes);
} catch (error) {
  console.log(
    JSON.stringify({
      ok: false,
      reason: error instanceof Error && 'code' in error ? error.code : 'release_manifest_invalid',
      detail: error instanceof Error ? error.message : String(error)
    })
  );
  process.exit(1);
}

if (args.root !== null) {
  const content = await verifyManifestAgainstRoot(manifest, args.root);
  if (!content.ok) {
    console.log(JSON.stringify(content));
    process.exit(1);
  }
}

console.log(
  JSON.stringify({
    ok: true,
    platform: manifest.platform,
    arch: manifest.arch,
    packageVersion: manifest.packageVersion,
    packageDigest: manifest.packageDigest,
    files: manifest.files.length
  })
);

function parseArgs(argv) {
  const parsed = { manifest: null, signature: null, 'public-key': null, root: null };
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
