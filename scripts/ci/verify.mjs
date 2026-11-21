import assert from 'node:assert/strict';
import { appendFileSync, globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { assertIdentity, ciDirectory, digest, identity, readJson } from './common.mjs';
import { suiteDefinitions, validatePlan } from './test-plan.mjs';
import { validateResult } from './run-tests.mjs';
import { validateCriticalPlan } from './critical-tests.mjs';

export const requiredJobs = [
  'prepare',
  'local-sqlite',
  'source-checks',
  'client-tests',
  'client-builds',
  'backend-tests',
  'deployment-image',
  'external-content-scanner'
];

export function verifyJobs(jobs, macos) {
  for (const name of requiredJobs)
    assert.equal(jobs[name]?.result, 'success', `Required job ${name}`);
  const result = jobs['external-content-scanner-macos']?.result;
  assert.equal(result, macos ? 'success' : 'skipped', 'macOS scanner result');
}

export function verifyReports(plan, planDigest, reports, context, attempt) {
  assertIdentity(plan, context);
  validatePlan(plan);
  const latest = new Map();
  const seen = new Set();
  for (const report of reports) {
    assert.equal(report.version, 1);
    assertIdentity(report, context);
    assert.equal(report.planDigest, planDigest, 'Report belongs to a different test plan');
    assert(Object.hasOwn(plan.suites, report.suite), `Unexpected suite: ${report.suite}`);
    assert(
      Number.isInteger(report.attempt) && report.attempt >= 1 && report.attempt <= attempt,
      'Invalid report attempt'
    );
    const previous = latest.get(report.suite);
    const key = `${report.suite}/${report.attempt}`;
    assert(!seen.has(key), `Duplicate report: ${key}`);
    seen.add(key);
    if (!previous || previous.attempt < report.attempt) latest.set(report.suite, report);
  }
  for (const [name, suite] of Object.entries(plan.suites)) {
    const report = latest.get(name);
    assert(report, `Missing test report: ${name}`);
    validateResult(report, suite);
  }
  return [...latest.values()];
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const macos = process.env.ENABLE_MACOS_SCANNER === 'true';
  verifyJobs(JSON.parse(process.env.CI_JOB_RESULTS || '{}'), macos);
  const planPath = join(ciDirectory, 'plan/plan.json');
  const plan = readJson(planPath);
  assert.deepEqual(
    Object.keys(plan.suites).sort(),
    Object.keys(suiteDefinitions(undefined, macos)).sort(),
    'Incomplete test plan'
  );
  assert.equal(Object.hasOwn(plan.suites, 'scanner-macos'), macos, 'Scanner configuration changed');
  validateCriticalPlan(plan);
  const reports = globSync('**/report.json', { cwd: join(ciDirectory, 'reports') }).map((file) =>
    readJson(join(ciDirectory, 'reports', file))
  );
  const results = verifyReports(
    plan,
    digest(readFileSync(planPath)),
    reports,
    identity(),
    Number(process.env.GITHUB_RUN_ATTEMPT || 1)
  );
  const lines = [
    '| Suite | Passed | Skipped | Todo | Minutes |',
    '| --- | ---: | ---: | ---: | ---: |'
  ];
  for (const report of results)
    lines.push(
      `| ${report.suite} | ${report.result.passed} | ${report.result.skipped} | ${report.result.todo} | ${(report.durationMs / 60000).toFixed(1)} |`
    );
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}
