import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { globSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { isPluginPath, productTestPaths } from './system-scope.mjs';
import { validateCriticalPlan } from './critical-tests.mjs';
import {
  assertFiles,
  ciDirectory,
  identity,
  readJson,
  relativeFile,
  root,
  writeJson
} from './common.mjs';

const sqliteFiles = [
  'tests/setup-contract.test.ts',
  'tests/sqlite-driver-conformance.test.ts',
  'tests/personal-local-device-trust.test.ts',
  'tests/personal-local-operation-surface.test.ts',
  'tests/app-store-skill-root.local.test.ts',
  'tests/session-admission-sqlite.test.ts',
  'tests/capability-grant-authority.sqlite.test.ts',
  'tests/model-catalog-sqlite.test.ts',
  'tests/artifact-guarded-import.sqlite.test.ts',
  'tests/sqlite-automation.test.ts'
];

export function suiteDefinitions(directory = root, macos = false) {
  const suites = {};
  for (const [project, count] of [
    ['serial', 6],
    ['unit', 4]
  ]) {
    for (let index = 1; index <= count; index++) {
      suites[`backend-${project}-${index}`] = {
        group: `backend-${project}`,
        cwd: '.',
        args: [`--project=${project}`, `--shard=${index}/${count}`]
      };
    }
  }
  for (let index = 1; index <= 2; index++) {
    suites[`client-${index}`] = {
      group: 'client',
      cwd: 'src/client',
      args: [`--shard=${index}/2`]
    };
  }
  suites.sqlite = { group: 'sqlite', cwd: '.', args: sqliteFiles };
  const scannerFiles = globSync(
    ['tests/app-store-external-*.test.ts', 'tests/skill-external-*.test.ts'],
    { cwd: directory }
  ).sort();
  assert(scannerFiles.length > 0, 'Scanner tests missing');
  suites['scanner-linux'] = {
    group: 'scanner-linux',
    cwd: '.',
    args: ['--maxWorkers=2', ...scannerFiles]
  };
  if (macos) suites['scanner-macos'] = { ...suites['scanner-linux'], group: 'scanner-macos' };
  return suites;
}

export function vitestCommand(directory, suite) {
  const cwd = resolve(directory, suite.cwd);
  const require = createRequire(join(cwd, 'package.json'));
  return { cwd, cli: join(dirname(require.resolve('vitest/package.json')), 'vitest.mjs') };
}

export function suiteEnvironment(suite, systemOnly = true) {
  const env = { ...process.env };
  if (systemOnly) {
    const client = suite.cwd === 'src/client';
    const files = productTestPaths.filter((file) =>
      file.startsWith(client ? 'src/client/' : 'tests/')
    );
    env.KEECO_CI_PLUGIN_TEST_EXCLUDES = JSON.stringify(
      client ? files.map((file) => file.slice('src/client/'.length)) : files
    );
  } else {
    delete env.KEECO_CI_PLUGIN_TEST_EXCLUDES;
  }
  return env;
}

export function discover(directory, suite, output, systemOnly = true) {
  const { cwd } = vitestCommand(directory, suite);
  mkdirSync(resolve(output, '..'), { recursive: true });
  rmSync(output, { force: true });
  execFileSync(
    process.execPath,
    [join(root, 'scripts/ci/discover-tests.mjs'), JSON.stringify(suite.args), output],
    {
      cwd,
      env: suiteEnvironment(suite, systemOnly),
      stdio: 'inherit'
    }
  );
  const files = readJson(output).map((entry) => relativeFile(directory, entry.file));
  assert(files.length > 0, 'Test discovery returned no files');
  assert.equal(new Set(files).size, files.length, 'Test files assigned to multiple projects');
  return files.sort();
}

export function validatePlan(plan) {
  assert.equal(plan.version, 1);
  assert(Object.keys(plan.suites).length > 0, 'Empty test plan');
  for (const [group, expected] of Object.entries(plan.groups)) {
    assert(expected.length > 0, `Empty test group: ${group}`);
    const actual = Object.values(plan.suites)
      .filter((suite) => suite.group === group)
      .flatMap((suite) => suite.files);
    assertFiles(actual, expected, group);
  }
  for (const [name, suite] of Object.entries(plan.suites)) {
    assert(Object.hasOwn(plan.groups, suite.group), `Unknown test group: ${name}`);
    assert(suite.files.length > 0, `Empty test shard: ${name}`);
    assert(!suite.files.some(isPluginPath), `Plugin test in system plan: ${name}`);
  }
}

export function createPlan(directory, destination, macos = false) {
  const suites = suiteDefinitions(directory, macos);
  const groups = {};
  for (const [name, suite] of Object.entries(suites)) {
    suite.files = discover(directory, suite, join(destination, `${name}.discovery.json`));
    if (name === 'sqlite') assertFiles(suite.files, sqliteFiles, 'SQLite contracts');
    if (!Object.hasOwn(groups, suite.group)) {
      const whole = { ...suite, args: suite.args.filter((arg) => !arg.startsWith('--shard=')) };
      groups[suite.group] = discover(
        directory,
        whole,
        join(destination, `${suite.group}.all.json`)
      );
    }
  }
  // Independently account for the full local discovery. Every omitted file must
  // have a known plugin owner, even if it lives outside the plugin workspace.
  const deferredPluginTests = [];
  for (const [name, cwd, included] of [
    [
      'backend',
      '.',
      Object.entries(groups)
        .filter(([group]) => group.startsWith('backend-'))
        .flatMap(([, files]) => files)
    ],
    ['client', 'src/client', groups.client]
  ]) {
    const all = discover(
      directory,
      { cwd, args: [] },
      join(destination, `${name}.all.json`),
      false
    );
    assertFiles(
      included,
      all.filter((file) => !isPluginPath(file)),
      `All ${name} system tests`
    );
    deferredPluginTests.push(...all.filter(isPluginPath));
  }
  const plan = {
    version: 1,
    ...identity(directory),
    scope: 'system',
    suites,
    groups,
    deferredPluginTests: deferredPluginTests.sort()
  };
  validatePlan(plan);
  validateCriticalPlan(plan);
  writeJson(join(destination, 'plan.json'), plan);
  return plan;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  createPlan(root, join(ciDirectory, 'plan'), process.env.ENABLE_MACOS_SCANNER === 'true');
}
