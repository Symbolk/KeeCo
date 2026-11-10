#!/usr/bin/env node
/**
 * Detached Ed25519 signature over an exact manifest file (A05, EC-08).
 *
 * Usage:
 *   node scripts/release/sign-manifest.mjs \
 *     --manifest <manifest.json> --private-key <pkcs8.pem> --out <manifest.sig>
 *
 * The private key never enters this repository; tests generate an ephemeral
 * keypair, and a real release signs with the operator's key.
 */

import { readFile, writeFile } from 'node:fs/promises';

import { signManifestBytes } from './manifest.mjs';

const args = parseArgs(process.argv.slice(2));
for (const field of ['manifest', 'private-key', 'out']) {
  if (args[field] === null) {
    console.error('usage: sign-manifest.mjs --manifest <file> --private-key <pem> --out <file>');
    process.exit(2);
  }
}

const manifestBytes = await readFile(args['manifest'], 'utf8').catch(() => null);
if (manifestBytes === null) {
  console.error(`refusing: manifest not readable: ${args['manifest']}`);
  process.exit(2);
}
const privateKeyPem = await readFile(args['private-key'], 'utf8').catch(() => null);
if (privateKeyPem === null) {
  console.error(`refusing: private key not readable: ${args['private-key']}`);
  process.exit(2);
}

try {
  const signature = signManifestBytes(manifestBytes, privateKeyPem);
  await writeFile(args.out, `${signature}\n`, { mode: 0o600 });
  console.log(JSON.stringify({ out: args.out, bytes: signature.length }));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

function parseArgs(argv) {
  const parsed = { manifest: null, 'private-key': null, out: null };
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
