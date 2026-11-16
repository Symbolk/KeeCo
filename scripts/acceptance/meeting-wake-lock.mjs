// Real Electron power-management and trusted IPC lifecycle; no audio/model substitutes.
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { electronBinary } from '../lib/electron-binary.mjs';
const root = await mkdtemp(join(tmpdir(), 'keeco-capture-power-'));
const evidence = resolve('.local/meeting-wake-lock');
const report = { passed: false, cleaned: false, modelCalls: 0, packaged: false };
try {
  await build({
    stdin: {
      contents: `
    import assert from 'node:assert/strict';
    import { createServer } from 'node:http';
    import { app, BrowserWindow, ipcMain, powerSaveBlocker } from 'electron';
    import { installCaptureWakeLocks } from ${JSON.stringify(resolve('apps/desktop/src/capture-wake-lock.ts'))};
    import { createSenderGuard } from ${JSON.stringify(resolve('apps/desktop/src/window-security.ts'))};
    app.setPath('userData', process.argv[2]);
    app.whenReady().then(async () => {
      const server = createServer((_request, response) => { response.setHeader('Content-Type','text/html'); response.end('<!doctype html><title>Capture lifecycle</title>'); });
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      const origin = 'http://127.0.0.1:' + server.address().port;
      const create = () => new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: ${JSON.stringify(resolve('apps/desktop/src/preload.cjs'))} } });
      const window = create(), foreign = create();
      const release = installCaptureWakeLocks(ipcMain, powerSaveBlocker, createSenderGuard(() => window, () => origin));
      const call = (script, target = window) => target.webContents.executeJavaScript(script);
      try {
        await Promise.all([window.loadURL(origin), foreign.loadURL(origin)]);
        await assert.rejects(() => call('keecoHost.acquireCaptureWakeLock()', foreign), /untrusted_capture_sender/);
        assert(window.webContents.getBackgroundThrottling());
        const id = await call('keecoHost.acquireCaptureWakeLock()');
        assert(powerSaveBlocker.isStarted(id));
        assert(!window.webContents.getBackgroundThrottling());
        await call('keecoHost.releaseCaptureWakeLock(' + id + ')');
        assert(!powerSaveBlocker.isStarted(id));
        assert(window.webContents.getBackgroundThrottling());
        const ids = await call('Promise.all(Array.from({length:8},()=>keecoHost.acquireCaptureWakeLock()))');
        await assert.rejects(() => call('keecoHost.acquireCaptureWakeLock()'), /capture_wake_lock_limit/);
        await call('keecoHost.releaseCaptureWakeLock(' + ids[0] + ')');
        assert(!window.webContents.getBackgroundThrottling());
        await window.loadURL(origin + '/reload');
        assert(window.webContents.getBackgroundThrottling());
        assert(ids.every(id => !powerSaveBlocker.isStarted(id)));
        const crashed = await call('keecoHost.acquireCaptureWakeLock()');
        assert(powerSaveBlocker.isStarted(crashed));
        await new Promise(resolve => { window.webContents.once('render-process-gone', resolve); window.webContents.forcefullyCrashRenderer(); });
        assert(!powerSaveBlocker.isStarted(crashed));
        console.log('CAPTURE_RESULT ' + JSON.stringify({ passed:true, checks:['trusted-ipc','actual-power-blocker-start-stop','bounded-lock-count','navigation-release','renderer-crash-release'] }));
      } catch(error) { console.log('CAPTURE_RESULT ' + JSON.stringify({passed:false,error:String(error.stack)})); process.exitCode=1; }
      finally { release(); foreign.destroy(); window.destroy(); server.close(); app.quit(); }
    });`,
      resolveDir: process.cwd(),
      loader: 'ts'
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outfile: join(root, 'main.cjs')
  });
  const child = spawn(electronBinary(), [join(root, 'main.cjs'), join(root, 'profile')], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '', NODE_OPTIONS: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on('data', () => {});
  const timeout = setTimeout(() => child.kill('SIGTERM'), 30000);
  try {
    report.exitCode = await new Promise((resolve, reject) => {
      child.once('exit', resolve);
      child.once('error', reject);
    });
  } finally {
    clearTimeout(timeout);
  }
  const line = output.split('\n').find((line) => line.startsWith('CAPTURE_RESULT '));
  if (line) report.result = JSON.parse(line.slice('CAPTURE_RESULT '.length));
  report.passed = report.exitCode === 0 && report.result?.passed === true;
  if (!report.passed) process.exitCode = 1;
} finally {
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
