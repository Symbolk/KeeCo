import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { changedScope, classifyPaths } from './system-scope.mjs';
import { packBuild, restoreBuild } from './build-artifact.mjs';
import { digest, relativeFile, root, writeJson } from './common.mjs';
import { summarizeResults, validateResult } from './run-tests.mjs';
import { discover, suiteDefinitions, validatePlan } from './test-plan.mjs';
import { requiredJobs, verifyJobs, verifyReports } from './verify.mjs';
import {
  criticalBackendFiles,
  criticalClientFiles,
  permissionMatrixMinimums,
  validateCriticalPlan,
  validateCriticalResult
} from './critical-tests.mjs';

const context = { sha: 'a'.repeat(40), runId: '123' };

function evidence() {
  const plan = {
    version: 1,
    ...context,
    groups: { backend: ['tests/a.test.ts', 'tests/b.test.ts'] },
    suites: {
      first: { group: 'backend', files: ['tests/a.test.ts'] },
      second: { group: 'backend', files: ['tests/b.test.ts'] }
    }
  };
  const reports = Object.entries(plan.suites).map(([suite, spec]) => ({
    version: 1,
    ...context,
    planDigest: 'digest',
    suite,
    attempt: 1,
    exitCode: 0,
    result: {
      success: true,
      passed: 1,
      failed: 0,
      skipped: 0,
      todo: 0,
      files: spec.files.map((path) => ({ path, status: 'passed' }))
    }
  }));
  return { plan, reports };
}

test('every required job rejects missing, failed, cancelled and skipped results', () => {
  const jobs = Object.fromEntries(requiredJobs.map((name) => [name, { result: 'success' }]));
  jobs.scope = { result: 'success', outputs: { scope: 'system' } };
  jobs['external-content-scanner-macos'] = { result: 'skipped' };
  verifyJobs(jobs, false);
  for (const name of requiredJobs) {
    for (const result of [undefined, 'failure', 'cancelled', 'skipped']) {
      assert.throws(() => verifyJobs({ ...jobs, [name]: { result } }, false), /Required job/);
    }
  }
  assert.throws(() => verifyJobs(jobs, true), /macOS/);
  jobs['external-content-scanner-macos'].result = 'success';
  verifyJobs(jobs, true);
});

test('historical plugin-only and mixed PRs select the intended system scope', () => {
  const office = 'packages/plugins/src/builtin/office/client/';
  // #181 changed exactly these two files. #172 and #170 also changed shared inputs.
  const ppt = [office + 'OfficePptEditor.tsx', office + 'OfficePptEditor.test.tsx'];
  assert.equal(classifyPaths(ppt), 'plugins');
  assert.equal(classifyPaths([...ppt, 'release-manifest.json']), 'plugins');
  assert.equal(classifyPaths(['release-manifest.json']), 'system');
  for (const system of [
    'src/client/shared/api/types/office.ts',
    'src/client/shared/locales/interface-en-US.json',
    'apps/api/src/sessions.ts',
    'packages/plugins/src/composition/index.ts',
    'packages/plugins/src/builtin/permissions/index.ts',
    'packages/plugins/src/builtin/sessions/service/src/project-git-operation.ts',
    'packages/plugins/src/modules/enterprise-link/flow/index.ts',
    'packages/plugins/src/builtin/credentials/service/src/index.ts',
    'packages/plugins/src/modules/agents/platform/src/index.ts',
    'packages/plugin-platform/src/index.ts',
    'packages/plugins/src/builtin/office/kernel/package.json',
    'package-lock.json',
    '.github/workflows/check.yml',
    'scripts/ci/plugin-test-owners.json',
    'tests/api-authz.test.ts'
  ])
    assert.equal(classifyPaths([...ppt, system]), 'system', system);
  assert.equal(classifyPaths([]), 'system');
  assert.equal(
    classifyPaths(['packages/plugins/src/modules/office/client/OfficePptEditor.tsx']),
    'plugins'
  );
});

test('changed scope accounts for both sides of a rename and unavailable push history', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'keeco-ci-scope-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init');
  git('config', 'user.name', 'CI fixture');
  git('config', 'user.email', 'ci@example.test');
  writeFileSync(join(cwd, 'host.ts'), 'host');
  git('add', '.');
  git('commit', '-m', 'host');
  const base = git('rev-parse', 'HEAD');
  const plugin = 'packages/plugins/src/builtin/demo';
  mkdirSync(join(cwd, plugin), { recursive: true });
  git('mv', 'host.ts', plugin + '/demo.ts');
  git('commit', '-m', 'move');
  assert.equal(
    changedScope('pull_request', { pull_request: { base: { sha: base } } }, cwd),
    'system'
  );
  const moved = git('rev-parse', 'HEAD');
  writeFileSync(join(cwd, plugin, 'demo.ts'), 'updated');
  git('add', '.');
  git('commit', '-m', 'plugin');
  for (const [event, payload] of [
    ['pull_request', { pull_request: { base: { sha: moved } } }],
    ['push', { before: moved }],
    ['merge_group', { merge_group: { base_sha: moved } }]
  ])
    assert.equal(changedScope(event, payload, cwd), 'plugins');
  assert.equal(changedScope('push', { before: 'f'.repeat(40) }, cwd), 'system');
  assert.equal(changedScope('workflow_dispatch', {}, cwd), 'system');
});

test('plugin-only verification requires a successful scope decision and every heavy job skipped', () => {
  const jobs = Object.fromEntries(
    [...requiredJobs, 'external-content-scanner-macos'].map((name) => [name, { result: 'skipped' }])
  );
  jobs.scope = { result: 'success', outputs: { scope: 'plugins' } };
  assert.equal(verifyJobs(jobs, true), 'plugins');
  for (const scope of [
    undefined,
    { result: 'skipped' },
    { result: 'success', outputs: { scope: 'unknown' } }
  ])
    assert.throws(() => verifyJobs({ ...jobs, scope }, false));
  for (const result of ['failure', 'cancelled', 'success', undefined])
    assert.throws(() => verifyJobs({ ...jobs, 'backend-tests': { result } }, false));
  assert.throws(() =>
    verifyJobs({ ...jobs, scope: { result: 'success', outputs: { scope: 'system' } } }, false)
  );
});

test('a complete report set passes and a missing shard fails', () => {
  const { plan, reports } = evidence();
  assert.equal(verifyReports(plan, 'digest', reports, context, 1).length, 2);
  assert.throws(
    () => verifyReports(plan, 'digest', reports.slice(1), context, 1),
    /Missing test report/
  );
});

test('shards must cover the unsharded discovery exactly once', () => {
  const { plan } = evidence();
  plan.suites.second.files = ['tests/a.test.ts'];
  assert.throws(() => validatePlan(plan), /duplicate files/);
  delete plan.suites.second;
  assert.throws(() => validatePlan(plan), /coverage mismatch/);
});

test('wrong commits, runs, plans, and future attempts cannot produce a green result', () => {
  for (const change of [
    { sha: 'b'.repeat(40) },
    { runId: '124' },
    { planDigest: 'other' },
    { attempt: 2 },
    { suite: 'unknown' }
  ]) {
    const { plan, reports } = evidence();
    Object.assign(reports[0], change);
    assert.throws(() => verifyReports(plan, 'digest', reports, context, 1));
  }
});

test('failed-job reruns reuse successful sibling reports and require the latest attempt to pass', () => {
  const { plan, reports } = evidence();
  const retry = { ...reports[0], attempt: 2 };
  reports[0] = { ...reports[0], exitCode: 1 };
  assert.equal(verifyReports(plan, 'digest', [...reports, retry], context, 2).length, 2);
  assert.throws(
    () => verifyReports(plan, 'digest', [...reports, { ...retry, exitCode: 1 }], context, 2),
    /exit successfully/
  );
  assert.throws(
    () => verifyReports(plan, 'digest', [retry, ...reports, reports[0]], context, 2),
    /Duplicate report/
  );
});

test('missing files, zero executed assertions and crashed processes fail verification', () => {
  const { plan, reports } = evidence();
  const report = reports[0];
  const suite = plan.suites.first;
  for (const result of [
    undefined,
    { ...report.result, passed: 0 },
    { ...report.result, success: false },
    { ...report.result, failed: 1 },
    { ...report.result, files: [] },
    { ...report.result, files: [{ path: suite.files[0], status: 'failed' }] }
  ]) {
    assert.throws(() => validateResult({ ...report, result }, suite));
  }
  assert.throws(() => validateResult({ ...report, exitCode: null }, suite));
});

test('Vitest reports retain skipped test names and normalize checkout paths', () => {
  const result = summarizeResults(
    {
      success: true,
      numPassedTests: 1,
      numFailedTests: 0,
      numPendingTests: 1,
      numTodoTests: 0,
      testResults: [
        {
          name: join(root, 'tests/example.test.ts'),
          startTime: 10,
          endTime: 30,
          status: 'passed',
          assertionResults: [
            { status: 'passed', fullName: 'runs' },
            { status: 'pending', fullName: 'needs external service' }
          ]
        }
      ]
    },
    root
  );
  assert.equal(result.files[0].path, 'tests/example.test.ts');
  assert.equal(result.files[0].durationMs, 20);
  assert.equal(result.files[0].passed, 1);
  assert.deepEqual(result.files[0].skipped, ['needs external service']);
});

test('critical contracts cannot disappear from discovery or move to a different job', () => {
  const plan = {
    suites: {
      backend: { group: 'backend-unit', files: [...criticalBackendFiles] },
      client: { group: 'client', files: [...criticalClientFiles] }
    }
  };
  validateCriticalPlan(plan);
  plan.suites.backend.files.pop();
  assert.throws(() => validateCriticalPlan(plan), /Critical test missing/);
  plan.suites.backend.files = [...criticalBackendFiles, criticalBackendFiles[0]];
  assert.throws(() => validateCriticalPlan(plan), /duplicated/);
  plan.suites.backend.files = [...criticalBackendFiles];
  plan.suites.backend.group = 'scanner-linux';
  assert.throws(() => validateCriticalPlan(plan), /Critical test missing/);
});

test('a green shard with silently skipped critical assertions is rejected', () => {
  const path = criticalBackendFiles[0];
  const suite = { group: 'backend-unit', files: [path] };
  const file = { path, status: 'passed', passed: 1, skipped: [] };
  const report = {
    exitCode: 0,
    result: { success: true, passed: 20, failed: 0, files: [file] }
  };
  validateResult(report, suite);
  file.passed = 0;
  assert.throws(() => validateResult(report, suite), /Critical test did not execute/);
  file.passed = 1;
  file.skipped = ['requires PostgreSQL'];
  assert.throws(() => validateResult(report, suite), /Critical assertion skipped/);
  for (const group of ['sqlite', 'scanner-linux', 'scanner-macos']) {
    assert.throws(() => validateResult(report, { ...suite, group }), /Critical assertion skipped/);
  }
});

test('Linux sandbox skips are limited to the exact Seatbelt cases and never include fail-closed coverage', () => {
  const path = 'tests/sandbox-execution.test.ts';
  const suite = { group: 'backend-serial', files: [path] };
  const file = {
    path,
    passed: 9,
    skipped: [
      'untrusted cancel kills the isolated tree and reports containment',
      'executes the sealed tool in the real sandbox lane with no host fallback',
      "seals the lane's registered tools when the submission carries none (session debug surface)",
      'holds the sealed lane tool for approval before any sandbox execution (T8)'
    ]
  };
  const report = { result: { files: [file] } };
  validateCriticalResult(report, suite);
  file.passed = 8;
  assert.throws(() => validateCriticalResult(report, suite), /Critical cases missing/);
  file.passed = 9;
  file.skipped.push(
    'refuses a sandbox-pinned graph before any model or tool execution without OS isolation'
  );
  assert.throws(() => validateCriticalResult(report, suite), /Critical assertion skipped/);
});

test('AppWeave Linux lifecycle and refusal cannot be skipped with the Seatbelt positive case', () => {
  const path = 'tests/appweave-installation.test.ts';
  const suite = { group: 'backend-serial', files: [path] };
  const file = {
    path,
    passed: 1,
    skipped: [
      'exposes one selectable desktop Bundle, fences stopped sessions and retains intent across restart'
    ]
  };
  const report = { result: { files: [file] } };
  validateCriticalResult(report, suite);
  file.skipped.push(
    'retains installed lifecycle state and refuses generated code without supported OS isolation'
  );
  assert.throws(() => validateCriticalResult(report, suite), /Critical assertion skipped/);
});

test('permission matrix partitions reject lost cases even when every reported case passes', () => {
  for (const [path, minimum] of Object.entries(permissionMatrixMinimums)) {
    const suite = { group: 'backend-serial', files: [path] };
    const file = { path, status: 'passed', passed: minimum, skipped: [] };
    const report = { result: { files: [file] } };
    validateCriticalResult(report, suite);
    file.passed--;
    assert.throws(() => validateCriticalResult(report, suite), /Critical cases missing/);
  }
});

test('only the named macOS browser assertion may be skipped in Linux browser acceptance', () => {
  const path = 'tests/interaction/browser-provider.test.ts';
  const suite = { group: 'backend-unit', files: [path] };
  const file = {
    path,
    passed: 20,
    skipped: [
      'WP05 Playwright provider (real browser) uses the pinned full headless browser on macOS so background password fields do not claim system keyboard input'
    ]
  };
  const report = { result: { files: [file] } };
  validateCriticalResult(report, suite);
  file.skipped.push('WP05 Playwright provider (real browser) opens a real browser');
  assert.throws(() => validateCriticalResult(report, suite), /Critical assertion skipped/);
});

function buildFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'keeco-ci-artifact-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  mkdirSync(join(directory, 'dist'));
  writeFileSync(join(directory, 'dist/index.js'), 'export const answer = 42;');
  writeFileSync(join(directory, 'package-lock.json'), '{}');
  const destination = join(directory, 'receipt');
  const checksum = packBuild(directory, destination, ['dist'], context);
  return { directory, destination, checksum };
}

test('build artifacts restore exact contents and remove stale generated files', (t) => {
  const { directory, destination, checksum } = buildFixture(t);
  writeFileSync(join(directory, 'dist/index.js'), 'stale');
  writeFileSync(join(directory, 'dist/removed.js'), 'stale');
  restoreBuild(directory, destination, checksum, context, ['dist']);
  assert.equal(readFileSync(join(directory, 'dist/index.js'), 'utf8'), 'export const answer = 42;');
  assert.throws(() => readFileSync(join(directory, 'dist/removed.js')), /ENOENT/);
});

test('checkout paths reject the checkout itself and every parent traversal', () => {
  for (const path of ['.', '..', '../outside', 'dist/../..', join(root, '..')]) {
    assert.throws(() => relativeFile(root, path), /outside checkout/);
  }
  assert.equal(relativeFile(root, join(root, 'packages/example/dist')), 'packages/example/dist');
});

test('all output roots are validated before any generated directory is removed', (t) => {
  const { directory, destination } = buildFixture(t);
  const path = join(destination, 'manifest.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  manifest.outputs.push('../outside');
  writeJson(path, manifest);
  assert.throws(
    () =>
      restoreBuild(directory, destination, digest(readFileSync(path)), context, manifest.outputs),
    /outside checkout/
  );
  assert.equal(readFileSync(join(directory, 'dist/index.js'), 'utf8'), 'export const answer = 42;');
});

test('wrong build identity, toolchain, manifest or archive fails before touching outputs', (t) => {
  const { directory, destination, checksum } = buildFixture(t);
  assert.throws(
    () => restoreBuild(directory, destination, checksum, { ...context, sha: 'b' }, ['dist']),
    /Commit mismatch/
  );
  assert.throws(() => restoreBuild(directory, destination, 'wrong', context, ['dist']), /checksum/);
  writeFileSync(join(directory, 'package-lock.json'), '{"changed":true}');
  assert.throws(
    () => restoreBuild(directory, destination, checksum, context, ['dist']),
    /toolchain/
  );
  writeFileSync(join(directory, 'package-lock.json'), '{}');
  writeFileSync(join(destination, 'build.tar.gz'), 'damaged');
  assert.throws(
    () => restoreBuild(directory, destination, checksum, context, ['dist']),
    /archive checksum/
  );
  assert.equal(readFileSync(join(directory, 'dist/index.js'), 'utf8'), 'export const answer = 42;');
});

test('packing rejects symbolic links that could expose files outside generated outputs', (t) => {
  const { directory, destination } = buildFixture(t);
  symlinkSync('../package-lock.json', join(directory, 'dist/link'));
  assert.throws(() => packBuild(directory, destination, ['dist'], context), /symbolic link/);
});

test('workflow matrices and final needs cover the registered suites', () => {
  const workflow = parse(readFileSync(join(root, '.github/workflows/check.yml'), 'utf8'));
  const jobs = workflow.jobs;
  assert(Object.hasOwn(workflow.on, 'merge_group'));
  assert.equal(jobs.verify.if, '${{ always() }}');
  for (const [name, job] of Object.entries(jobs)) {
    if (name === 'external-content-scanner-macos') continue;
    assert(job['runs-on'].includes('self-hosted'), `${name} must use the self-hosted CI pool`);
    assert(job['runs-on'].includes('keeco-prod'), `${name} must select the CI runner label`);
    assert(job['runs-on'].includes('isolated-docker'), `${name} must use isolated Docker`);
  }
  const cancellation = parse(
    readFileSync(join(root, '.github/workflows/cancel-merged-pr-checks.yml'), 'utf8')
  );
  assert.deepEqual(cancellation.jobs.merged['runs-on'], jobs.verify['runs-on']);
  const firstGateStep = jobs.verify.steps[0];
  assert.equal(firstGateStep.name, 'Reject failed or cancelled prerequisites before checkout');
  assert.equal(
    firstGateStep.if,
    "${{ always() && (contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled')) }}"
  );
  assert.match(firstGateStep.run, /exit 1/);
  assert.equal(jobs.prepare.needs, 'scope');
  assert.equal(jobs.prepare.if, "needs.scope.outputs.scope == 'system'");
  for (const step of jobs.verify.steps.filter(
    (step) => step.uses === 'actions/download-artifact@v4'
  ))
    assert.equal(step.if, "needs.scope.outputs.scope == 'system'");
  assert.equal(jobs['deployment-image'].needs, 'prepare');
  const sandboxPreparation = jobs['backend-tests'].steps.find(
    (step) => step.name === 'Prepare native Linux workspace sandbox'
  );
  assert(sandboxPreparation);
  assert.match(sandboxPreparation.run, /apt-get install .*bubblewrap/);
  assert.match(
    sandboxPreparation.run,
    /bwrap --unshare-all --die-with-parent --ro-bind \/ \/ -- \/bin\/true/
  );
  assert(
    jobs['backend-tests'].steps.indexOf(sandboxPreparation) <
      jobs['backend-tests'].steps.findIndex(
        (step) => step.name === 'Run backend test shard with an isolated database'
      )
  );
  const suites = suiteDefinitions(root, true);
  const backend = jobs['backend-tests'].strategy.matrix.include.map(
    ({ project, shard }) => `backend-${project}-${shard.split('/')[0]}`
  );
  const client = jobs['client-tests'].strategy.matrix.shard.map(
    (shard) => `client-${shard.split('/')[0]}`
  );
  assert.deepEqual(
    [...backend, ...client, 'sqlite', 'scanner-linux', 'scanner-macos'].sort(),
    Object.keys(suites).sort()
  );
  assert.deepEqual(
    [...jobs.verify.needs].sort(),
    ['scope', ...requiredJobs, 'external-content-scanner-macos'].sort()
  );
  for (const name of [
    'backend-tests',
    'client-tests',
    'client-builds',
    'local-sqlite',
    'source-checks',
    'external-content-scanner'
  ]) {
    assert.equal(jobs[name].needs, 'prepare');
    assert.equal(
      jobs[name].steps.find((step) => step.uses === 'actions/setup-node@v4').with['node-version'],
      '${{ needs.prepare.outputs.node-version }}'
    );
    assert(
      jobs[name].steps.some((step) => step.run === 'node scripts/ci/build-artifact.mjs restore')
    );
    assert(
      !jobs[name].steps.some((step) =>
        /npm (test|run build:server|run build:test)/.test(step.run || '')
      )
    );
  }
  assert.equal(jobs.prepare.outputs['node-version'], '${{ steps.node.outputs.node-version }}');
  assert.equal(jobs.prepare.steps.find((step) => step.id === 'node').uses, 'actions/setup-node@v4');
  for (const job of Object.values(jobs)) {
    const upload = job.steps.find((step) => step.name === 'Save test evidence');
    if (upload) assert.equal(upload.with['if-no-files-found'], 'error');
  }
  assert(jobs.prepare.steps.some((step) => step.run === 'npm run build:test'));
  assert(
    jobs['external-content-scanner-macos'].steps.some((step) => step.run === 'npm run build:test')
  );
});

test('discovery applies the real Vitest sequencer without executing test modules', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'keeco-ci-discovery-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const suite = {
    cwd: '.',
    args: ['--project=unit', 'tests/boundaries.test.ts', 'tests/boundaries-api-coverage.test.ts']
  };
  const all = discover(root, suite, join(directory, 'all.json'));
  const first = discover(
    root,
    { ...suite, args: [...suite.args, '--shard=1/2'] },
    join(directory, 'first.json')
  );
  const second = discover(
    root,
    { ...suite, args: [...suite.args, '--shard=2/2'] },
    join(directory, 'second.json')
  );
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  assert.deepEqual([...first, ...second].sort(), all);
});
