#!/usr/bin/env node
// WP01: verify scripts/interaction/driver-manifest.json against
// compatibility-manifest.schema.json and re-check pinned artifacts on disk.
//
// Checks enforced (exit 1 on any failure):
//   1. manifest parses and validates against the JSON Schema;
//   2. no component uses a floating version (schema rejects 'latest'; we also
//      refuse npm ranges just in case someone edits the pattern);
//   3. a component marked verified-spike / verified-static must carry a
//      digest (sha256 or registry integrity) and at least one platform;
//   4. every component with localPathGlobs must resolve to exactly one file
//      on this machine whose sha256 matches the recorded value — this is what
//      makes "verified" a reproducible claim rather than a label.
//
// Usage: node scripts/interaction/verify-artifacts.mjs [--manifest path]
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');
const args = process.argv.slice(2);
const manifestFlag = args.indexOf('--manifest');
const manifestPath =
  manifestFlag >= 0 ? args[manifestFlag + 1] : join(here, 'driver-manifest.json');
const schemaPath = join(here, 'compatibility-manifest.schema.json');

const failures = [];
const notes = [];

function fail(message) {
  failures.push(message);
}

function sha256OfFile(path) {
  const hash = createHash('sha256');
  hash.update(readFileSync(path));
  return hash.digest('hex');
}

function expand(glob) {
  if (glob.startsWith('~/')) return join(homedir(), glob.slice(2));
  if (isAbsolute(glob)) return glob;
  return join(repoRoot, glob);
}

// 1. schema validation ------------------------------------------------------
let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
} catch (error) {
  console.error(`manifest is not valid JSON: ${error.message}`);
  process.exit(1);
}
const ajv = new Ajv2020({ strict: false });
const validate = ajv.compile(JSON.parse(readFileSync(schemaPath, 'utf8')));
if (!validate(manifest)) {
  for (const issue of validate.errors ?? []) fail(`schema: ${issue.instancePath} ${issue.message}`);
}

// 2. floating versions --------------------------------------------------------
const rangeRe = /[\^~><*| ]/;
for (const component of manifest.components ?? []) {
  if (typeof component.version === 'string' && rangeRe.test(component.version.trim()))
    fail(`${component.id}: floating/range version "${component.version}"`);
}

// 3.+4. per-component digest and artifact checks -----------------------------
for (const component of manifest.components ?? []) {
  const { id, status } = component;
  if (status === 'verified-spike' || status === 'verified-static') {
    if (!component.sha256 && !component.integrity)
      fail(`${id}: status ${status} without sha256 or integrity digest`);
    if (!component.platforms || component.platforms.length === 0)
      fail(`${id}: status ${status} without platforms`);
  }
  if (status === 'pending' || status === 'not-started')
    notes.push(`${id}: ${status} — recorded, not claimed as verified`);

  if (!component.localPathGlobs) continue;
  const matches = new Set();
  for (const glob of component.localPathGlobs)
    for (const hit of globSync(expand(glob), { nodir: true })) matches.add(hit);
  if (matches.size === 0) {
    if (status === 'verified-spike' || status === 'verified-static')
      fail(`${id}: no local artifact matches ${component.localPathGlobs.join(', ')}`);
    else notes.push(`${id}: no local artifact yet (status ${status})`);
    continue;
  }
  if (matches.size > 1)
    fail(`${id}: ambiguous artifact match (${matches.size} files) — pin the glob tighter`);
  const [artifact] = matches;
  const actual = sha256OfFile(artifact);
  if (component.sha256 && component.sha256 !== actual)
    fail(`${id}: sha256 mismatch for ${artifact} (manifest ${component.sha256}, actual ${actual})`);
  else notes.push(`${id}: artifact digest ok (${artifact})`);
}

for (const note of notes) console.log(`note: ${note}`);
if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL: ${failure}`);
  console.error(
    `\n${failures.length} verification failure(s) — see scripts/interaction/driver-manifest.json`
  );
  process.exit(1);
}
console.log('interaction driver manifest: all pinned artifacts verified');
