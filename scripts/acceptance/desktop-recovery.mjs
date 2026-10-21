#!/usr/bin/env node
// Development-host smoke with disposable SQLite, attachments, cookies and keychain identity.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';

if (process.platform !== 'darwin')
  throw new Error('This smoke currently targets macOS development hosts.');
const require = createRequire(import.meta.url);
const root = await mkdtemp(join(tmpdir(), 'keeco-recovery-'));
const data = join(root, 'data');
const evidence = resolve('.local/desktop-recovery');
const report = { isolated: true, installedPackage: false, checks: [], cleaned: false };
let host;
let backendPid;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(read) {
  const end = Date.now() + 60_000;
  while (Date.now() < end) {
    const value = await read();
    if (value) return value;
    await pause(200);
  }
  throw new Error('Desktop recovery smoke timed out');
}
async function launch(nodeBinary = process.execPath) {
  host = await _electron.launch({
    executablePath: require('electron'),
    args: [
      resolve('apps/desktop'),
      `--user-data-dir=${join(root, 'browser')}`,
      '--data-root',
      data,
      '--node-binary',
      nodeBinary,
      '--no-tray',
      '--acceptance'
    ],
    env: { ...process.env, NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '' },
    timeout: 60_000
  });
  return host.firstWindow();
}
async function close() {
  if (!host) return;
  await host.close();
  host = undefined;
  if (backendPid) {
    await until(async () => {
      try {
        process.kill(backendPid, 0);
        return false;
      } catch {
        return true;
      }
    });
    backendPid = undefined;
  }
}
try {
  await mkdir(evidence, { recursive: true });
  const page = await launch();
  const status = await until(async () => {
    const value = await readFile(join(data, 'run/desktop-status.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null);
    if (value?.backend.phase === 'failed') throw new Error(value.backend.lastError?.code);
    return value?.backend.phase === 'ready' ? value : null;
  });
  backendPid = status.backend.pid;
  assert.equal(status.app.packaged, false);
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:/);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(
    () =>
      globalThis.document.querySelectorAll('button').length > 0 &&
      globalThis.document.body.innerText.length > 80
  );
  await page.evaluate(() =>
    globalThis.localStorage.setItem('keeco-recovery-acceptance', 'retained')
  );
  report.checks.push('isolated_current_workspace_host_started');
  await host.evaluate(
    ({ BrowserWindow }) =>
      new Promise((resolve, reject) => {
        const contents = BrowserWindow.getAllWindows()[0].webContents;
        const timeout = setTimeout(
          () => reject(new Error('Renderer did not reload after crash')),
          15_000
        );
        contents.once('did-finish-load', () => {
          clearTimeout(timeout);
          resolve(true);
        });
        contents.forcefullyCrashRenderer();
      })
  );
  await until(() =>
    host.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(
        "document.querySelectorAll('button').length > 0 && document.body.innerText.length > 80"
      )
    )
  );
  // A crashed CDP Page handle stays invalid even after Electron replaces its
  // renderer. Inspect the recovered native webContents, not that stale handle.
  const recoveredPage = await host.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    return {
      retained: await contents.executeJavaScript(
        "localStorage.getItem('keeco-recovery-acceptance')"
      ),
      screenshot: (await contents.capturePage()).toPNG().toString('base64')
    };
  });
  assert.equal(recoveredPage.retained, 'retained');
  const recovered = JSON.parse(await readFile(join(data, 'run/desktop-status.json'), 'utf8'));
  assert.equal(recovered.backend.pid, backendPid);
  await writeFile(join(evidence, 'recovered.png'), Buffer.from(recoveredPage.screenshot, 'base64'));
  report.checks.push('real_renderer_crash_reloads_same_backend_and_preserves_browser_storage');
  await close();
  report.checks.push('shutdown_drains_isolated_backend');

  const failure = await launch(join(root, 'missing-node'));
  await failure.getByText('缺少本地运行组件', { exact: false }).waitFor();
  assert.ok((await failure.locator('body').innerText()).includes('desktop_node_runtime_missing'));
  assert.equal(await failure.evaluate(() => typeof globalThis.keecoHost), 'undefined');
  await failure.screenshot({ path: join(evidence, 'startup-failure.png') });
  report.checks.push('missing_runtime_has_safe_specific_diagnostic_without_preload');
} catch (error) {
  report.failure = error.stack;
  process.exitCode = 1;
} finally {
  try {
    await close();
  } catch (error) {
    report.shutdownFailure = error.message;
    process.exitCode = 1;
  }
  if (!host && !backendPid) {
    await rm(root, { recursive: true, force: true });
    const name = `KeeCo Acceptance ${createHash('sha256').update(data).digest('hex').slice(0, 16)}`;
    const removed = spawnSync('security', [
      'delete-generic-password',
      '-s',
      `${name} Safe Storage`
    ]);
    report.keychainCleaned = removed.status === 0 || removed.status === 44;
    report.cleaned = report.keychainCleaned;
  }
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
