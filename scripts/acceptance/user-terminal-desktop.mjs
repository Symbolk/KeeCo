/** Current macOS Electron host, private capability channel and real PTY; isolated data only. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';

assert.equal(process.platform, 'darwin', 'This acceptance entry requires macOS');
const root = await mkdtemp(join(tmpdir(), 'keeco-terminal-desktop-'));
const data = join(root, 'data');
const evidence = resolve(
  '.local/user-terminal-desktop-acceptance',
  new Date().toISOString().replaceAll(':', '-')
);
await mkdir(evidence, { recursive: true });
const report = { passed: false, cleaned: false, installedPackage: false, checks: [], errors: [] };
let host, backendPid, shellPid;
const alive = (pid) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== 'ESRCH';
  }
};
async function until(test, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await test();
    if (result) return result;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Desktop terminal acceptance timeout');
}
try {
  host = await _electron.launch({
    executablePath: resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
    args: [
      resolve('apps/desktop'),
      '--node-binary',
      process.execPath,
      `--user-data-dir=${join(root, 'browser')}`,
      '--data-root',
      data,
      '--no-tray',
      '--acceptance'
    ],
    env: { ...process.env, NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '' },
    timeout: 60000
  });
  const status = await until(async () => {
    const value = await readFile(join(data, 'run/desktop-status.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null);
    if (value?.backend.phase === 'failed') throw new Error('Isolated desktop backend failed');
    return value?.backend.phase === 'ready' ? value : null;
  }, 60000);
  backendPid = status.backend.pid;
  assert.equal(status.app.packaged, false);
  const config = await readFile(join(data, 'config.yaml'), 'utf8');
  assert.ok(config.includes('cookieName: keeco_desktop_acceptance') && config.includes(data));
  const page = await host.firstWindow();
  await page.waitForURL(`${status.backend.origin}/**`);
  await until(() => page.evaluate(async () => (await fetch('/api/v1/me')).ok));
  const request = (path, body) =>
    page.evaluate(
      async ({ path, body }) => {
        const response = await fetch(
          path,
          body === undefined
            ? {}
            : {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body)
              }
        );
        if (!response.ok) throw new Error(`Terminal request failed: ${response.status}`);
        return response.json();
      },
      { path, body }
    );
  const environment = await request('/api/v1/user-terminals/environment');
  assert.equal(environment.available, true);
  // The managed backend's contained HOME must stay inside this acceptance data root.
  assert.ok(environment.directory.startsWith(data), environment.directory);
  report.checks.push(
    'real desktop private-channel capability, isolated SQLite/cookie/home and installed PTY discovery'
  );
  const info = await request('/api/v1/user-terminals', {
    requestKey: 'desktop-terminal',
    shell: environment.shells[0].path
  });
  const { lease } = await request(`/api/v1/user-terminals/${info.id}`, {
    action: 'attach',
    takeControl: false
  });
  await request(`/api/v1/user-terminals/${info.id}`, {
    action: 'write',
    lease,
    data: "printf 'DESKTOP_%s\\n' OK; echo $$ > terminal-shell.pid\r"
  });
  await until(async () =>
    (await request(`/api/v1/user-terminals/${info.id}`, { action: 'read' })).frame?.data.includes(
      'DESKTOP_OK'
    )
  );
  shellPid = Number(
    (await readFile(join(environment.directory, 'terminal-shell.pid'), 'utf8')).trim()
  );
  assert.ok(shellPid > 0 && alive(shellPid));
  report.checks.push('real managed backend shell input/output without capability substitution');
  await host.close();
  host = undefined;
  await until(() => !alive(backendPid) && !alive(shellPid), 10000);
  report.checks.push(
    'desktop shutdown disposes Cordis terminal, receives PTY exit and stops managed backend'
  );
  report.passed = true;
} catch (error) {
  report.errors.push(error.stack ?? String(error));
} finally {
  await host?.close().catch((error) => report.errors.push(String(error)));
  await until(() => !alive(backendPid) && !alive(shellPid), 10000).catch((error) =>
    report.errors.push(String(error))
  );
  await writeFile(
    join(evidence, 'backend.log'),
    await readFile(join(data, 'logs/backend.log'), 'utf8').catch(() => '')
  );
  if (!alive(backendPid) && !alive(shellPid)) {
    const name = `KeeCo Acceptance ${createHash('sha256').update(data).digest('hex').slice(0, 16)} Safe Storage`;
    const cleanup = spawnSync('security', ['delete-generic-password', '-s', name], {
      encoding: 'utf8'
    });
    if (cleanup.status === 0 || cleanup.status === 44) {
      await rm(root, { recursive: true, force: true });
      report.cleaned = true;
    } else report.errors.push('Isolated keychain cleanup failed; retained temporary data');
  } else report.errors.push('Owned process remains; retained temporary data');
  report.passed &&= report.cleaned && report.errors.length === 0;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ evidence, ...report }, null, 2));
  if (!report.passed) process.exitCode = 1;
}
