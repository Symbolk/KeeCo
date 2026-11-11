#!/usr/bin/env node
/** G0 and personal-local chat engineering gate. Fixtures own disposable SQLite roots/ports/credentials.
 * No daily config or business data is read. This is not the P1 semantic-quality gate. */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const temporary = await mkdtemp(join(tmpdir(), 'keeco-data-g0-report-'));
const report = join(temporary, 'vitest.json');
const run = (binary, args) =>
  new Promise((accept, reject) => {
    const child = spawn(binary, args, {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}` }
    });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? accept() : reject(new Error(`G0 command failed (${code})`))
    );
  });
try {
  await run('npm', ['run', 'build:server']);
  await run(process.execPath, [
    'node_modules/vitest/vitest.mjs',
    'run',
    'tests/data-plugin-installation.test.ts',
    'tests/data-plugin-local-owners.test.ts',
    'tests/data-plugin-cross-data.test.ts',
    'tests/data-plugin-chat.test.ts',
    'tests/data-plugin-attachments.test.ts',
    'tests/data-plugin-natural.test.ts',
    'tests/data-plugin-model-parameters.test.ts',
    '--reporter=default',
    '--reporter=json',
    `--outputFile.json=${report}`
  ]);
  await run('npm', [
    'run',
    'test:client',
    '--',
    'app/plugins/catalog/SessionPluginComposer.test.tsx'
  ]);
  const result = JSON.parse(await readFile(report, 'utf8'));
  console.log(
    JSON.stringify(
      {
        gate: 'data-plugin-g0-and-local-chat',
        existingChatComposer: 'passed',
        engineering: result.success ? 'passed' : 'failed',
        tests: result.numTotalTests,
        passed: result.numPassedTests,
        failed: result.numFailedTests,
        modelProvider: 'isolated-deterministic-http',
        semanticQuality: 'not_run',
        dailyHostInstalled: false
      },
      null,
      2
    )
  );
  if (!result.success) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await rm(temporary, { recursive: true, force: true });
}
