#!/usr/bin/env node
/**
 * Update admission for a desktop build (A05, EC-08).
 *
 * Admission is a DECISION, never an install: nothing here writes to the
 * current installation. The caller may apply an admitted update; a refusal
 * leaves the running product exactly as it was.
 *
 * Order matters and is asserted by `tests/desktop-update-admission.test.ts`:
 *   1. no channel (missing/unreadable signature or key, no manifest)
 *      -> `update_channel_not_configured`
 *   2. present but invalid signature           -> `update_signature_invalid`
 *   3. staging contents do not match manifest  -> `update_content_mismatch`
 *
 * CLI:
 *   node scripts/release/update-admission.mjs \
 *     --staging <dir> --manifest <file> --signature <file> --public-key <pem>
 */

import { readFile } from 'node:fs/promises';

import { parseManifest, verifyManifestAgainstRoot, verifyManifestSignature } from './manifest.mjs';

/**
 * @param {{
 *   staging: string,
 *   manifestPath: string | null,
 *   signaturePath: string | null,
 *   publicKeyPath: string | null
 * }} input
 */
export async function admitUpdate({ staging, manifestPath, signaturePath, publicKeyPath }) {
  if (typeof staging !== 'string' || staging.length === 0) {
    return {
      ok: false,
      reason: 'update_channel_not_configured',
      detail: 'no staging tree supplied'
    };
  }
  if (signaturePath === null || publicKeyPath === null) {
    return {
      ok: false,
      reason: 'update_channel_not_configured',
      detail: 'a detached signature and a pinned public key are both required'
    };
  }
  const manifestBytes =
    manifestPath === null ? null : await readFile(manifestPath, 'utf8').catch(() => null);
  const signature = await readFile(signaturePath, 'utf8').catch(() => null);
  const publicKey = await readFile(publicKeyPath, 'utf8').catch(() => null);
  if (manifestBytes === null || signature === null || publicKey === null) {
    return {
      ok: false,
      reason: 'update_channel_not_configured',
      detail: 'no signed update metadata is staged'
    };
  }

  const signed = verifyManifestSignature(manifestBytes, signature, publicKey);
  if (!signed.ok) {
    return { ok: false, reason: 'update_signature_invalid', detail: signed.detail };
  }

  let manifest;
  try {
    manifest = parseManifest(manifestBytes);
  } catch (error) {
    return {
      ok: false,
      reason: 'update_manifest_invalid',
      detail: error instanceof Error ? error.message : String(error)
    };
  }

  const content = await verifyManifestAgainstRoot(manifest, staging);
  if (!content.ok) {
    return { ok: false, reason: 'update_content_mismatch', detail: content.detail };
  }

  return {
    ok: true,
    packageVersion: manifest.packageVersion,
    platform: manifest.platform,
    arch: manifest.arch,
    packageDigest: manifest.packageDigest,
    files: manifest.files.length
  };
}

if (process.argv[1]?.endsWith('update-admission.mjs') === true) {
  const args = parseArgs(process.argv.slice(2));
  if (args.staging === null) {
    console.error(
      'usage: update-admission.mjs --staging <dir> [--manifest <file>] [--signature <file>] [--public-key <pem>]'
    );
    process.exit(2);
  }
  const verdict = await admitUpdate({
    staging: args.staging,
    manifestPath: args.manifest,
    signaturePath: args.signature,
    publicKeyPath: args['public-key']
  });
  console.log(JSON.stringify(verdict));
  process.exit(verdict.ok ? 0 : 1);
}

function parseArgs(argv) {
  const parsed = { staging: null, manifest: null, signature: null, 'public-key': null };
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
