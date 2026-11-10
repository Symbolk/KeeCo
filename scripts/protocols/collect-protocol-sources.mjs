#!/usr/bin/env node
// P25a source collection verifier.
//
// Re-downloads every pinned official artifact listed in
// tests/fixtures/protocols/sources.lock.json from its recorded origin URL and
// compares sha256 (and bytes, where recorded) against the lock manifest, so
// anyone can re-verify the archived files without trusting this repo.
//
// This script only downloads and hashes bytes. It NEVER writes into the repo
// (results stay in memory unless --save <dir> is passed), NEVER executes any
// downloaded content, and reads no credentials — all URLs are public raw
// GitHub / npm endpoints recorded in the lock manifest.
//
// Usage:
//   node scripts/protocols/collect-protocol-sources.mjs [--save <dir>]
// Network is required; each fetch has a 30s timeout.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import process from 'node:process';
import { Buffer } from 'node:buffer';

// fetch / AbortSignal are Node >= 18 globals, but the repo ESLint config
// deliberately whitelists only console/process/URL — reach them through
// globalThis instead of widening the config.
const { fetch, AbortSignal } = globalThis;

const args = process.argv.slice(2);
let saveDir = null;
if (args[0] === '--save') {
  if (!args[1]) {
    console.error('collect-protocol-sources: --save requires a directory argument');
    process.exit(2);
  }
  saveDir = path.resolve(args[1]);
  fs.mkdirSync(saveDir, { recursive: true });
}

const repoRoot = path.resolve(new URL('.', import.meta.url).pathname, '..', '..');
const lockPath = path.join(repoRoot, 'tests', 'fixtures', 'protocols', 'sources.lock.json');
const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));

const failures = [];
let verified = 0;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function fetchBytes(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

const targets = [];
for (const entry of lock.entries ?? []) {
  if (
    entry.kind === 'official-schema' ||
    entry.kind === 'official-meta' ||
    entry.kind === 'official-proto'
  ) {
    if (!entry.origin?.url) {
      failures.push(`${entry.path}: official entry has no origin.url to re-download`);
      continue;
    }
    targets.push({
      label: entry.path,
      url: entry.origin.url,
      sha256: entry.sha256,
      bytes: entry.bytes
    });
  }
}
for (const reference of lock.referenceDigests ?? []) {
  targets.push({
    label: `${reference.url} (reference, not stored)`,
    url: reference.url,
    sha256: reference.sha256
  });
}
for (const sdk of lock.sdks ?? []) {
  if (sdk.tarball) {
    targets.push({
      label: `${sdk.name}@${sdk.version} tarball`,
      url: sdk.tarball,
      sha256: null,
      integrity: sdk.integrity,
      npm: `${sdk.name}@${sdk.version}`
    });
  }
}
if (targets.length === 0) {
  console.error('collect-protocol-sources: lock manifest lists nothing to verify');
  process.exit(1);
}

for (const target of targets) {
  try {
    const buf = await fetchBytes(target.url);
    if (target.integrity) {
      // npm integrity: base64 sha512 of the tarball
      const expected = Buffer.from(target.integrity.replace('sha512-', ''), 'base64').toString(
        'hex'
      );
      const got = sha512Hex(buf);
      if (got !== expected) {
        failures.push(
          `${target.label}: npm integrity mismatch (expected ${expected.slice(0, 16)}…, got ${got.slice(0, 16)}…)`
        );
        continue;
      }
    } else {
      const got = sha256(buf);
      if (got !== target.sha256) {
        failures.push(`${target.label}: sha256 mismatch (expected ${target.sha256}, got ${got})`);
        continue;
      }
      if (typeof target.bytes === 'number' && target.bytes !== buf.length) {
        failures.push(
          `${target.label}: byte length mismatch (expected ${target.bytes}, got ${buf.length})`
        );
        continue;
      }
    }
    if (saveDir && !target.label.includes('(reference')) {
      const safeName = target.label.replaceAll('/', '__');
      fs.writeFileSync(path.join(saveDir, safeName), buf);
    }
    verified += 1;
    console.log(`verified ${target.label}`);
  } catch (error) {
    failures.push(`${target.label}: ${error.message}`);
  }
}

function sha512Hex(buf) {
  return crypto.createHash('sha512').update(buf).digest('hex');
}

console.log(
  `collect-protocol-sources: ${verified}/${targets.length} sources re-downloaded and digest-verified, ${failures.length} failed`
);
if (failures.length > 0) {
  console.error('FAILURES:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK');
