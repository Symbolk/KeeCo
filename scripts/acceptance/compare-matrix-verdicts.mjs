#!/usr/bin/env node
/**
 * Compare two edge-cloud matrix verdict files (the `--json` output of
 * scripts/acceptance/edge-cloud-matrix.mjs).
 *
 * T-prime must never inherit an old pass set: every item is compared with the
 * T1259 baseline, regressions are named, and fixed/newly-failing test titles
 * are listed so each failure can be returned to its owner. This tool reads
 * verdict JSON only — it never runs a test, build, service or migration.
 *
 * Usage:
 *   node scripts/acceptance/compare-matrix-verdicts.mjs \
 *     --prior <matrix-T1259.json> --current <matrix-Tprime.json> \
 *     [--json <delta.json>] [--runner <edge-cloud-matrix.mjs>] \
 *     [--expect-matrix-sha <sha256>] [--allow-matrix-change] \
 *     [--allow-regressions] [--require-all-pass] [--quiet]
 *
 * Exit codes: 0 = no regressions (and, with --require-all-pass, every item
 * passed); 1 = regressions (or not everything passed under --require-all-pass);
 * 2 = usage or input error.
 *
 * manual/blocked are NOT passes; a transition out of passed is always a
 * regression, including passed -> manual/blocked.
 */

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const STATUSES = ['passed', 'failed', 'manual', 'blocked'];

const USAGE = `Usage: compare-matrix-verdicts.mjs --prior <json> --current <json>
  [--json <out>] [--runner <matrix-runner.mjs>] [--expect-matrix-sha <sha>]
  [--allow-matrix-change] [--allow-regressions] [--require-all-pass] [--quiet]`;

function fail(message) {
  console.error(`compare-matrix-verdicts: ${message}`);
  process.exit(2);
}

function parseArgs(argv) {
  const args = {
    prior: null,
    current: null,
    json: null,
    runner: null,
    expectMatrixSha: null,
    allowMatrixChange: false,
    allowRegressions: false,
    requireAllPass: false,
    quiet: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--prior') args.prior = argv[++index] ?? null;
    else if (arg === '--current') args.current = argv[++index] ?? null;
    else if (arg === '--json') args.json = argv[++index] ?? null;
    else if (arg === '--runner') args.runner = argv[++index] ?? null;
    else if (arg === '--expect-matrix-sha') args.expectMatrixSha = argv[++index] ?? null;
    else if (arg === '--allow-matrix-change') args.allowMatrixChange = true;
    else if (arg === '--allow-regressions') args.allowRegressions = true;
    else if (arg === '--require-all-pass') args.requireAllPass = true;
    else if (arg === '--quiet') args.quiet = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      process.exit(0);
    } else fail(`unknown argument: ${arg}`);
  }
  if (!args.prior || !args.current) fail('both --prior and --current are required');
  return args;
}

async function readVerdicts(path, label) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    fail(`${label} verdict file is not readable: ${path}: ${String(error)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    fail(`${label} verdict file is not JSON: ${path}: ${String(error)}`);
  }
  if (parsed?.version !== 1 || !Array.isArray(parsed?.items)) {
    fail(`${label} file is not a matrix verdict (version 1 with an items array): ${path}`);
  }
  const seen = new Set();
  const items = new Map();
  for (const item of parsed.items) {
    if (typeof item?.id !== 'string' || !STATUSES.includes(item?.status)) {
      fail(
        `${label} has an item without a known id/status: ${JSON.stringify(item)?.slice(0, 200)}`
      );
    }
    if (seen.has(item.id)) fail(`${label} repeats item id ${item.id}`);
    seen.add(item.id);
    items.set(item.id, item);
  }
  return { path: resolve(path), meta: parsed, items };
}

/**
 * Vitest prints one FAIL preamble per failing test:
 *   FAIL  tests/x.test.ts > describe > test name
 * The identity is file-scoped and stable across runs; item ids are not enough
 * because one file can serve several matrix items.
 */
function failingTests(item) {
  const identities = new Set();
  for (const line of String(item.detail ?? '').split('\n')) {
    const match = /^\s*FAIL\s+(\S+)\s+>\s+(.+?)\s*$/u.exec(line);
    if (match) identities.add(`${match[1]} > ${match[2]}`);
  }
  return identities;
}

function counts(items) {
  const result = { passed: 0, failed: 0, manual: 0, blocked: 0, total: 0 };
  for (const item of items.values()) {
    result[item.status] += 1;
    result.total += 1;
  }
  return result;
}

async function sha256OfFile(path) {
  const bytes = await readFile(path);
  return createHash('sha256').update(bytes).digest('hex');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const prior = await readVerdicts(args.prior, 'prior');
  const current = await readVerdicts(args.current, 'current');

  const priorSha = prior.meta.matrixSha256 ?? null;
  const currentSha = current.meta.matrixSha256 ?? null;
  const matrixChanged = priorSha !== currentSha;
  if (matrixChanged && !args.allowMatrixChange) {
    fail(
      `matrix changed between verdicts (${priorSha ?? 'unknown'} -> ${currentSha ?? 'unknown'}); ` +
        're-run the full matrix on the new snapshot or pass --allow-matrix-change'
    );
  }
  if (args.expectMatrixSha !== null && args.expectMatrixSha !== currentSha) {
    fail(`current matrix sha ${currentSha ?? 'unknown'} != expected ${args.expectMatrixSha}`);
  }
  if (priorSha === null || currentSha === null) {
    fail('both verdict files must record matrixSha256');
  }

  const missing = [...prior.items.keys()].filter((id) => !current.items.has(id));
  const added = [...current.items.keys()].filter((id) => !prior.items.has(id));
  const regressions = [];
  const improvements = [];
  const stillFailing = [];
  const statusChanges = [];

  for (const [id, before] of prior.items) {
    const after = current.items.get(id);
    if (!after) continue;
    if (before.status !== after.status) {
      const entry = {
        id,
        owner: after.owner ?? before.owner ?? null,
        from: before.status,
        to: after.status
      };
      statusChanges.push(entry);
      // Only `passed` counts as passing. A pass that becomes manual/blocked is
      // a regression exactly like a pass that becomes failed; nothing can fall
      // back into an unexecuted state unnoticed.
      if (before.status === 'passed' && after.status !== 'passed') regressions.push(entry);
      else if (before.status !== 'passed' && after.status === 'passed') improvements.push(entry);
    }
    if (before.status === 'failed' && after.status === 'failed') {
      const beforeTests = failingTests(before);
      const afterTests = failingTests(after);
      const fixed = [...beforeTests].filter((test) => !afterTests.has(test));
      const newlyFailing = [...afterTests].filter((test) => !beforeTests.has(test));
      stillFailing.push({ id, owner: after.owner ?? before.owner ?? null, fixed, newlyFailing });
    }
  }

  // File+test identities are shared across items; the global delta is what an
  // owner reads when one file backs several items.
  const priorTests = new Set();
  const currentTests = new Set();
  for (const item of prior.items.values()) {
    if (item.status === 'failed') for (const test of failingTests(item)) priorTests.add(test);
  }
  for (const item of current.items.values()) {
    if (item.status === 'failed') for (const test of failingTests(item)) currentTests.add(test);
  }
  const tests = {
    fixed: [...priorTests].filter((test) => !currentTests.has(test)).sort(),
    newlyFailing: [...currentTests].filter((test) => !priorTests.has(test)).sort(),
    stillFailing: [...currentTests].filter((test) => priorTests.has(test)).sort()
  };

  const priorCounts = counts(prior.items);
  const currentCounts = counts(current.items);
  const runnerSha = args.runner === null ? null : await sha256OfFile(args.runner).catch(() => null);
  if (args.runner !== null && runnerSha === null) fail(`--runner is not readable: ${args.runner}`);

  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    prior: {
      path: prior.path,
      matrixSha256: priorSha,
      startedAt: prior.meta.startedAt ?? null,
      counts: priorCounts
    },
    current: {
      path: current.path,
      matrixSha256: currentSha,
      startedAt: current.meta.startedAt ?? null,
      platform: current.meta.platform ?? null,
      arch: current.meta.arch ?? null,
      node: current.meta.node ?? null,
      strict: current.meta.strict ?? null,
      runnerSha256: runnerSha,
      counts: currentCounts
    },
    matrixChanged,
    missingItems: missing,
    addedItems: added,
    regressions,
    improvements,
    statusChanges,
    stillFailing,
    tests
  };

  if (args.json !== null)
    await writeFile(args.json, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  if (!args.quiet) {
    const line = (label, value) => console.log(`${label.padEnd(10)} ${value}`);
    console.log(`prior   ${prior.path}`);
    console.log(`current ${current.path}`);
    if (runnerSha !== null) console.log(`runner  sha256:${runnerSha}`);
    console.log(
      `matrix  ${currentSha}${matrixChanged ? ` (CHANGED from ${priorSha})` : ' (unchanged)'}`
    );
    line('prior', formatCounts(priorCounts));
    line('current', formatCounts(currentCounts));
    console.log('');
    console.log(`missing items     ${missing.length}${listSuffix(missing)}`);
    console.log(`added items       ${added.length}${listSuffix(added)}`);
    console.log(`regressions       ${regressions.length}`);
    for (const entry of regressions) {
      console.log(`  ${entry.id} [${entry.owner ?? 'unknown'}] ${entry.from} -> ${entry.to}`);
    }
    console.log(`improvements      ${improvements.length}`);
    for (const entry of improvements) {
      console.log(`  ${entry.id} [${entry.owner ?? 'unknown'}] ${entry.from} -> ${entry.to}`);
    }
    console.log(`still failing     ${stillFailing.length}`);
    for (const entry of stillFailing) {
      const parts = [];
      if (entry.fixed.length > 0) parts.push(`${entry.fixed.length} test(s) fixed`);
      if (entry.newlyFailing.length > 0)
        parts.push(`${entry.newlyFailing.length} NEW test failure(s)`);
      console.log(
        `  ${entry.id} [${entry.owner ?? 'unknown'}]${parts.length ? ` ${parts.join(', ')}` : ''}`
      );
    }
    console.log('');
    console.log(`failing tests fixed        ${tests.fixed.length}`);
    for (const test of tests.fixed) console.log(`  + ${test}`);
    console.log(`failing tests newly failing ${tests.newlyFailing.length}`);
    for (const test of tests.newlyFailing) console.log(`  - ${test}`);
    console.log(`failing tests still failing ${tests.stillFailing.length}`);
  }

  const allPass = currentCounts.passed === currentCounts.total;
  if (regressions.length > 0 && !args.allowRegressions) {
    console.error(`FAILED: ${regressions.length} regression(s) against the prior snapshot`);
    process.exit(1);
  }
  if (args.requireAllPass && !allPass) {
    console.error(
      `FAILED: ${currentCounts.passed}/${currentCounts.total} passed; manual/blocked are not passes`
    );
    process.exit(1);
  }
  if (!args.quiet) console.log('OK: no regressions');
}

function formatCounts(value) {
  return `passed ${value.passed} failed ${value.failed} manual ${value.manual} blocked ${value.blocked} total ${value.total}`;
}

function listSuffix(values) {
  if (values.length === 0) return '';
  const preview = values.slice(0, 12).join(',');
  return `: ${preview}${values.length > 12 ? `,… (+${values.length - 12})` : ''}`;
}

await main();
