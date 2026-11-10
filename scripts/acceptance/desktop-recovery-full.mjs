// Exercises the real packaged Electron relaunch path with a disposable host.
// The backend is explicitly the current workspace; this is not installer certification.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const evidence = resolve('.local/desktop-recovery-full');
const app = resolve(
  process.argv[2] ??
    '.local/desktop-recovery-full/build/mac-arm64/KeeCo Recovery Acceptance.app/Contents/MacOS/KeeCo Recovery Acceptance'
);
const root = await mkdtemp(join(tmpdir(), 'keeco-burst-'));
const data = join(root, 'data');
const profile = join(root, 'browser');
const report = {
  isolated: true,
  packagedHost: true,
  currentWorkspaceBackend: true,
  installerAcceptance: false,
  checks: [],
  cleaned: false
};
let child,
  ws,
  seq = 0;
const pending = new Map();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(fn, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      // A process exit or an incomplete status write is expected during relaunch.
    }
    await wait(200);
  }
  throw Error('Recovery acceptance timed out');
}
async function port() {
  const s = createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
const inspector = await port();
const status = async () =>
  JSON.parse(await readFile(join(data, 'run/desktop-status.json'), 'utf8'));
const persist = () =>
  writeFile(join(evidence, 'full-report.json'), JSON.stringify(report, null, 2));
const check = async (name) => {
  report.checks.push(name);
  await persist();
  console.log('PASS ' + name);
};
async function connect() {
  ws?.close();
  const endpoint = await until(async () => {
    const r = await fetch(`http://127.0.0.1:${inspector}/json/list`);
    return (await r.json())[0]?.webSocketDebuggerUrl;
  });
  ws = new globalThis.WebSocket(endpoint);
  await new Promise((r, j) => {
    ws.addEventListener('open', r, { once: true });
    ws.addEventListener('error', j, { once: true });
  });
  ws.addEventListener('message', (event) => {
    const v = JSON.parse(event.data);
    if (v.id) {
      const p = pending.get(v.id);
      pending.delete(v.id);
      if (v.error) p?.reject(Error(v.error.message));
      else p?.resolve(v.result);
    }
  });
  ws.addEventListener('close', () => {
    for (const p of pending.values()) p.reject(Error('Inspector closed'));
    pending.clear();
  });
  await evaluate(
    "globalThis.recoveryElectron=process.getBuiltinModule('module').createRequire(process.resourcesPath+'/acceptance.cjs')('electron'); true"
  );
}
async function evaluate(expression) {
  const id = ++seq;
  const promise = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  ws.send(
    JSON.stringify({
      id,
      method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true }
    })
  );
  const timer = setTimeout(() => {
    pending.get(id)?.reject(Error('Inspector command timed out'));
    pending.delete(id);
  }, 15000);
  const result = await promise.finally(() => clearTimeout(timer));
  if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
  return result.result?.value;
}
const render = (expression) =>
  evaluate(
    `recoveryElectron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(${JSON.stringify(expression)})`
  );
async function ready() {
  await until(async () => (await status()).backend.phase === 'ready');
  await until(() =>
    render("document.querySelectorAll('button').length > 0 && document.body.innerText.length > 80")
  );
}
async function gone(pid) {
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  });
}
async function crashReload() {
  const start = Date.now();
  await evaluate(
    "new Promise(resolve => { const c = recoveryElectron.BrowserWindow.getAllWindows()[0].webContents; c.once('did-finish-load',()=>resolve(true)); c.forcefullyCrashRenderer(); })"
  );
  await ready();
  return Date.now() - start;
}
try {
  await mkdir(evidence, { recursive: true });
  child = spawn(
    app,
    [
      `--inspect=127.0.0.1:${inspector}`,
      `--user-data-dir=${profile}`,
      '--data-root',
      data,
      '--node-binary',
      process.execPath,
      '--backend-entry',
      resolve('apps/api/dist/local-entry.js'),
      '--acceptance',
      '--no-tray'
    ],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '', NODE_OPTIONS: '' },
      stdio: ['ignore', 'ignore', 'pipe']
    }
  );
  child.stderr.on('data', () => {});
  await connect();
  await ready();
  const initial = await status();
  assert.equal(initial.app.packaged, true);
  const firstPid = await evaluate('process.pid');
  const firstBackend = initial.backend.pid;
  await render("localStorage.setItem('keeco-burst-draft','保留连续崩溃前的草稿'); true");
  report.reloadMs = [];
  for (let i = 0; i < 3; i++) {
    report.reloadMs.push(await crashReload());
    assert.equal((await status()).backend.pid, firstBackend);
    assert.equal(await render("localStorage.getItem('keeco-burst-draft')"), '保留连续崩溃前的草稿');
  }
  await check('three_real_crashes_reload_same_backend_and_retain_storage');
  // Do not await the dead renderer; the fourth crash must exit and relaunch the host.
  await evaluate(
    'setTimeout(()=>recoveryElectron.BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer(),300); true'
  );
  ws.close();
  await gone(firstPid);
  await gone(firstBackend);
  await connect();
  await ready();
  const secondPid = await evaluate('process.pid');
  const secondBackend = (await status()).backend.pid;
  assert.notEqual(firstPid, secondPid);
  assert.notEqual(firstBackend, secondBackend);
  assert.equal(await render("localStorage.getItem('keeco-burst-draft')"), '保留连续崩溃前的草稿');
  const recovery = JSON.parse(await readFile(join(profile, 'renderer-recovery.json'), 'utf8'));
  assert.ok(recovery.lastRestartAt > Date.now() - 60000);
  report.processes = { firstPid, firstBackend, secondPid, secondBackend };
  await check('fourth_crash_really_relaunches_packaged_host_after_draining_backend');
  for (let i = 0; i < 3; i++) await crashReload();
  // Observe native dialog without replacing recovery decisions or UI implementation.
  await evaluate(
    'globalThis.recoveryDialogs=[]; const original=recoveryElectron.dialog.showMessageBox.bind(recoveryElectron.dialog); recoveryElectron.dialog.showMessageBox=(...args)=>{recoveryDialogs.push(args[1]); return original(...args);}; true'
  );
  await evaluate(
    'setTimeout(()=>recoveryElectron.BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer(),300); true'
  );
  await until(async () => (await evaluate('recoveryDialogs.length')) === 1);
  assert.equal(await evaluate('process.pid'), secondPid);
  assert.equal((await status()).backend.pid, secondBackend);
  report.dialog = await evaluate('recoveryDialogs[0]');
  assert.deepEqual(report.dialog.buttons, ['暂不处理', '重新启动', '退出']);
  await check('second_crash_burst_stops_at_persisted_cooldown_and_shows_native_choices');
  await writeFile(
    join(evidence, 'awaiting-native-restart.json'),
    JSON.stringify({ inspector, root, app, phase: 'click_restart' }),
    { mode: 0o600 }
  );
  console.log('AWAITING_NATIVE_RESTART');
  ws.close();
  await gone(secondPid);
  await gone(secondBackend);
  await connect();
  await ready();
  const thirdPid = await evaluate('process.pid');
  assert.notEqual(thirdPid, secondPid);
  assert.equal(await render("localStorage.getItem('keeco-burst-draft')"), '保留连续崩溃前的草稿');
  await check('native_manual_restart_recovers_and_preserves_storage');
  const finalBackend = (await status()).backend.pid;
  await evaluate('setTimeout(()=>recoveryElectron.app.quit(),50); true');
  ws.close();
  await gone(thirdPid);
  await gone(finalBackend);
  await check('all_restarted_hosts_drain_their_backend');
} catch (error) {
  report.failure = error.stack;
  console.error(error);
  await persist();
  process.exitCode = 1;
} finally {
  try {
    if (ws?.readyState === 1)
      await evaluate(
        "setTimeout(()=>process.getBuiltinModule('module').createRequire(process.resourcesPath+'/acceptance.cjs')('electron').app.quit(),10); true"
      );
  } catch {
    // The inspector may already be gone after a successful quit.
  }
  ws?.close();
  child?.kill('SIGTERM');
  if (child?.pid)
    await gone(child.pid).catch(() => {
      child.kill('SIGKILL');
    });
  const last = await status().catch(() => null);
  if (last?.backend.pid)
    await gone(last.backend.pid).catch((e) => {
      report.shutdownFailure = String(e);
    });
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  const name = `KeeCo Acceptance ${createHash('sha256').update(data).digest('hex').slice(0, 16)}`;
  const removed = spawnSync('security', ['delete-generic-password', '-s', `${name} Safe Storage`]);
  report.keychainCleaned = [0, 44].includes(removed.status);
  report.cleaned = !report.shutdownFailure && report.keychainCleaned;
  await persist();
  console.log(JSON.stringify(report));
}
