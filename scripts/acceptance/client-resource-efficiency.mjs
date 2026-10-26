import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
import { electronBinary } from '../lib/electron-binary.mjs';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-resource-acceptance-'));
const evidence = resolve('.local/client-resource-efficiency');
const report = {
  isolated: true,
  installedPackage: false,
  passed: false,
  cleaned: false,
  checks: [],
  pageErrors: []
};
let host, server;
try {
  await mkdir(evidence, { recursive: true });
  const data = join(root, 'data');
  await mkdir(data);
  const port = await allocateLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;
  const template = await readFile('apps/desktop/resources/config.desktop.yaml', 'utf8');
  await writeFile(
    join(data, 'config.yaml'),
    template
      .replaceAll('{{port}}', String(port))
      .replaceAll('{{dataRoot}}', data)
      .replace('cookieName: keeco_desktop', 'cookieName: keeco_resource_acceptance') +
      '\ndev:\n  ui:\n    upstream: http://127.0.0.1:5173\n',
    { mode: 0o600 }
  );
  server = createServer((_request, response) => {
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'cache-control': 'public, max-age=3600'
    });
    response.end(Buffer.alloc(1024 * 1024, 42));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  host = await _electron.launch({
    executablePath: electronBinary(),
    args: [
      resolve('apps/desktop'),
      `--user-data-dir=${join(root, 'browser')}`,
      '--data-root',
      data,
      '--node-binary',
      process.execPath,
      '--no-tray',
      '--acceptance',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding'
    ],
    env: { ...process.env, NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '' },
    timeout: 60000
  });
  const page = await host.firstWindow();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  await page.waitForURL((url) => url.origin === origin, { timeout: 60000 });
  await host.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setSize(1280, 940);
    window.hide();
  });
  let commandReads = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/session-commands/standard') commandReads++;
  });
  await page.goto(origin + '/settings?section=performance');
  await page.getByRole('button', { name: '清理缓存', exact: true }).waitFor();
  await page.evaluate(async () => {
    globalThis.localStorage.setItem('resource-acceptance-draft', 'preserve');
    await new Promise((done, reject) => {
      const request = globalThis.indexedDB.open('resource-acceptance-drafts', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('drafts');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('drafts', 'readwrite');
        transaction.objectStore('drafts').put('preserve', 'draft');
        transaction.oncomplete = () => {
          db.close();
          done();
        };
      };
    });
  });
  await host.evaluate(
    async ({ session }, { cacheUrl, origin }) => {
      await session.defaultSession.cookies.set({
        url: origin,
        name: 'resource_acceptance_cookie',
        value: 'preserve'
      });
      await (await session.defaultSession.fetch(cacheUrl)).arrayBuffer();
    },
    { cacheUrl: `http://127.0.0.1:${server.address().port}/cache.bin`, origin }
  );
  report.before = await host.evaluate(async ({ session }) => session.defaultSession.getCacheSize());
  assert.ok(report.before > 0);
  await page.getByRole('button', { name: '清理缓存', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('status').filter({ hasText: '缓存已清理。' }).waitFor();
  report.after = await host.evaluate(async ({ session }) => session.defaultSession.getCacheSize());
  assert.ok(report.after < report.before, JSON.stringify(report));
  const preserved = await page.evaluate(async () => {
    const stored = await new Promise((done, reject) => {
      const request = globalThis.indexedDB.open('resource-acceptance-drafts', 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('drafts', 'readonly');
        const value = transaction.objectStore('drafts').get('draft');
        value.onsuccess = () => {
          done(value.result);
          db.close();
        };
      };
    });
    return { local: globalThis.localStorage.getItem('resource-acceptance-draft'), indexed: stored };
  });
  assert.deepEqual(preserved, { local: 'preserve', indexed: 'preserve' });
  const cookies = await host.evaluate(
    async ({ session }, origin) => session.defaultSession.cookies.get({ url: origin }),
    origin
  );
  assert.ok(
    cookies.some(
      (cookie) => cookie.name === 'resource_acceptance_cookie' && cookie.value === 'preserve'
    )
  );
  report.checks.push(
    'keyboard clear reduces actual HTTP cache and preserves cookies, localStorage and IndexedDB'
  );
  const capture = async (name) => {
    await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive());
    await page.screenshot({ path: join(evidence, name), fullPage: true, animations: 'disabled' });
    await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
  };
  await capture('desktop.png');
  await host.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setMinimumSize(320, 400);
    window.setSize(390, 844);
  });
  report.narrowWidth = await page.evaluate(() => globalThis.innerWidth);
  assert.equal(report.narrowWidth, 390);
  await page.getByRole('button', { name: '清理缓存', exact: true }).scrollIntoViewIfNeeded();
  assert.ok(await page.getByRole('button', { name: '清理缓存', exact: true }).isVisible());
  await capture('narrow.png');
  report.checks.push('390px layout keeps the cache operation reachable');
  const readsBeforeIdle = commandReads;
  await new Promise((done) => setTimeout(done, 12_000));
  report.idleCommandReads = commandReads - readsBeforeIdle;
  assert.ok(report.idleCommandReads <= 1);
  report.checks.push('no repeated command catalog polling in a 12-second idle window');
  await page.route('**/api/v1/system/local-performance*', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'ISOLATED_FAILURE', message: 'isolated failure' } })
    })
  );
  await page.reload();
  await page.getByText('本机用量暂不可用', { exact: true }).waitFor({ timeout: 40_000 });
  await page.getByRole('button', { name: '清理缓存', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '缓存已清理。' }).waitFor();
  report.checks.push('cache clearing remains usable while backend measurements fail');
  await host.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('keeco-host:clear-caches');
    ipcMain.handle('keeco-host:clear-caches', () => {
      throw new Error('isolated_cache_failure');
    });
  });
  await page.getByRole('button', { name: '清理缓存', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: '缓存未完全清理，请重试。' }).waitFor();
  assert.equal(await page.getByRole('status').filter({ hasText: '缓存已清理。' }).count(), 0);
  report.checks.push('failed clearing stays retryable and does not claim success');
  assert.equal(report.pageErrors.length, 0, JSON.stringify(report.pageErrors));
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  process.exitCode = 1;
} finally {
  await host?.close().catch(() => undefined);
  if (server) await new Promise((done) => server.close(done));
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
