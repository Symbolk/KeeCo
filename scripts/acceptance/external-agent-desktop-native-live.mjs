// Reproduce the desktop host's scrubbed environment without touching daily data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildBackendEnvironment } from '../../apps/desktop/dist/backend-supervisor.js';

const containedHome = await mkdtemp(join(tmpdir(), 'keeco-desktop-native-env-'));
const evidence = resolve('.local/external-agent-setup-live');
const host = spawn(process.execPath, ['scripts/acceptance/external-agent-setup-live.mjs'], {
  cwd: resolve('.'),
  env: buildBackendEnvironment({
    platform: process.platform,
    homeDir: containedHome,
    tmpDir: tmpdir(),
    ...(process.platform === 'win32' ? { systemRoot: process.env.SystemRoot } : {})
  }),
  stdio: ['ignore', 'pipe', 'pipe']
});
const hostExit = once(host, 'exit');
let report;
try {
  await new Promise((resolveReady, reject) => {
    const timer = setTimeout(() => reject(new Error('isolated_desktop_host_timeout')), 60_000);
    let output = '';
    host.stdout.on('data', (chunk) => {
      output += chunk.toString();
      if (output.includes('Isolated KeeCo ready:')) {
        clearTimeout(timer);
        resolveReady();
      }
    });
    host.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    host.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('isolated_desktop_host_exited'));
    });
  });
  const task = spawn(process.execPath, ['scripts/acceptance/external-agent-native-live.mjs'], {
    cwd: resolve('.'),
    stdio: ['ignore', 'inherit', 'inherit']
  });
  const [code] = await once(task, 'exit');
  assert.equal(code, 0, 'native tasks must succeed under the desktop backend environment');
  report = JSON.parse(await readFile(join(evidence, 'native-tasks.json'), 'utf8'));
  report.backendEnvironment = 'desktop-contained-home';
} finally {
  host.kill('SIGTERM');
  const timeout = setTimeout(() => host.kill('SIGKILL'), 30_000);
  const [code] = await hostExit;
  clearTimeout(timeout);
  await rm(containedHome, { recursive: true, force: true });
  assert.equal(code, 0, 'isolated host must confirm cleanup');
  const cleanup = JSON.parse(await readFile(join(evidence, 'report.json'), 'utf8'));
  assert.equal(cleanup.cleaned, true);
  if (report) {
    report.cleaned = true;
    await writeFile(join(evidence, 'desktop-native-tasks.json'), JSON.stringify(report, null, 2));
  }
}
