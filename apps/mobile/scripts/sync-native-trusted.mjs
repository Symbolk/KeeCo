#!/usr/bin/env node
/**
 * Copies the closed trusted bundle into the Android native asset directory
 * and records its sha256 in a manifest the Gradle build verifies.
 *
 * Reproducibility contract (phase 4 packaging):
 *  - the ONLY input is apps/mobile/dist-trusted/trusted-identity.js, the
 *    artifact produced by `npm run build:trusted -w @keeco/mobile`;
 *  - the copy is byte-exact;
 *  - android/app/src/main/assets/keeco/manifest.json records the sha256;
 *  - the Gradle task `verifyTrustedBundle` fails the build when the packaged
 *    asset does not match BOTH the manifest AND the current dist-trusted
 *    artifact — a stale packaged bundle can never build silently.
 *
 * The asset lives under assets/ (native-private): it is never part of the
 * public/ web directory the WebView serves, so the UI cannot read, replace
 * or even see the trusted bundle source.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, '../dist-trusted/trusted-identity.js');
const targetDir = resolve(here, '../android/app/src/main/assets/keeco');
const target = resolve(targetDir, 'trusted-identity.js');
const manifest = resolve(targetDir, 'manifest.json');

const bytes = readFileSync(source);
const sha256 = createHash('sha256').update(bytes).digest('hex');

mkdirSync(targetDir, { recursive: true });
copyFileSync(source, target);
writeFileSync(manifest, `${JSON.stringify({ file: 'trusted-identity.js', sha256 }, null, 2)}\n`);

console.log(`synced trusted bundle: ${bytes.length} bytes, sha256 ${sha256}`);
