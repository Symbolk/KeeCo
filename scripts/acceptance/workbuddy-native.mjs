// Runs the installed WorkBuddy with its own existing account and native model.
// Each scenario owns a fresh KeeCo database, attachments, cookie and project.
// This consumes real provider quota. No simulated model endpoint is started.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const evidence = resolve('.local/external-agent-setup-live');
await mkdir(evidence, { recursive: true });
const provider = process.argv.includes('--codex') ? 'codex' : 'workbuddy';
const nativeResume = process.argv.includes('--native-resume');
const requested = process.argv
  .slice(2)
  .filter((arg) => !['--native-resume', '--codex'].includes(arg));
const scenarios = requested.length
  ? requested
  : ['approve', 'reject-write', 'reject-edit', 'cancel-write', 'revoke-write', 'large-prompt'];
assert.ok(
  scenarios.every((scenario) =>
    [
      'approve',
      'reject-write',
      'reject-edit',
      'cancel-write',
      'revoke-write',
      'large-prompt'
    ].includes(scenario)
  )
);
const report = { realNativeModel: true, results: [], passed: false };
let stopped = false;
let activeHost, activeTask;
const stop = () => {
  stopped = true;
  activeTask?.kill('SIGTERM');
  activeHost?.kill('SIGTERM');
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
try {
  for (const scenario of scenarios) {
    assert.equal(stopped, false, 'acceptance interrupted');
    const host = spawn(process.execPath, ['scripts/acceptance/external-agent-setup-live.mjs'], {
      stdio: ['ignore', 'pipe', 'ignore']
    });
    activeHost = host;
    const ended = new Promise((resolve, reject) => {
      host.once('error', reject);
      host.once('exit', (code) => resolve(code));
    });
    let ready = false;
    let buffer = '';
    host.stdout.on('data', (chunk) => {
      buffer = (buffer + chunk).slice(-4096);
      ready ||= buffer.includes('Isolated KeeCo ready:');
    });
    const result = { scenario, passed: false, cleaned: false };
    report.results.push(result);
    let task;
    try {
      for (let count = 0; !ready && count < 300 && host.exitCode === null && !stopped; count++)
        await delay(100);
      assert.ok(ready && !stopped, 'isolated host did not become ready');
      task = spawn(
        process.execPath,
        [
          'scripts/acceptance/external-agent-tasks-live.mjs',
          `--${provider}-only`,
          '--native',
          '--project',
          ...(nativeResume ? ['--native-resume'] : []),
          scenario === 'large-prompt' ? '--large-prompt' : `--file-scenario=${scenario}`
        ],
        { stdio: 'inherit' }
      );
      activeTask = task;
      const code = await new Promise((resolve, reject) => {
        task.once('error', reject);
        task.once('exit', resolve);
      });
      assert.equal(code, 0, `real task failed: ${scenario}`);
      const taskReport = JSON.parse(
        await readFile(
          join(
            evidence,
            scenario === 'large-prompt' ? 'tasks.json' : `tasks-${provider}-${scenario}.json`
          ),
          'utf8'
        )
      );
      result.task = taskReport.tasks[0];
      result.passed = true;
    } finally {
      if (task?.exitCode === null) task.kill('SIGTERM');
      host.kill('SIGTERM');
      const deadline = AbortSignal.timeout(30_000);
      while (host.exitCode === null && !deadline.aborted) await delay(100);
      if (host.exitCode === null) host.kill('SIGKILL');
      assert.equal(await ended, 0, 'isolated host cleanup failed');
      const cleanup = JSON.parse(await readFile(join(evidence, 'report.json'), 'utf8'));
      assert.equal(cleanup.cleaned, true);
      result.cleaned = true;
      activeHost = undefined;
      activeTask = undefined;
    }
  }
  report.passed = true;
} catch (error) {
  report.failure = String(error);
  process.exitCode = 1;
} finally {
  await writeFile(
    join(evidence, `${provider}-native${nativeResume ? '-resume' : ''}.json`),
    JSON.stringify(report, null, 2)
  );
}
