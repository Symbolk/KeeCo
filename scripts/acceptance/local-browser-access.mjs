import { checkSharedProjectFile } from './project-file-contract.mjs';
// Redirect only the OS browser launch into a disposable Chromium profile. Authorization,
// both app processes, SQLite, cookies, and every business request run normally.
/* global location, caches, WebSocket */
import assert from 'node:assert/strict';
import { createServer, get, request as httpRequest } from 'node:http';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron, chromium } from 'playwright';
import { desktopOwner } from './desktop-owner.mjs';

const root = await mkdtemp(join(tmpdir(), 'keeco-browser-access-'));
const data = join(root, 'data');
let desktop, browser, page, origin, hostOrigin, hostPage;
async function launch() {
  desktop = await _electron.launch({
    args: [
      resolve('apps/desktop'),
      '--node-binary',
      process.execPath,
      '--data-root',
      data,
      '--user-data-dir=' + join(root, 'desktop-profile'),
      '--acceptance',
      '--no-tray'
    ]
  });
  hostPage = await desktop.firstWindow({ timeout: 90_000 });
  await hostPage.waitForURL((url) => url.protocol === 'http:', { timeout: 60_000 });
  hostOrigin = new URL(hostPage.url()).origin;
  origin = hostOrigin.replace('127.0.0.1', 'keeco-' + new URL(hostOrigin).port + '.localhost');
  const { identity } = await desktopOwner(hostPage, hostOrigin, 'keeco_desktop_acceptance');
  await desktop.evaluate(({ dialog, shell }) => {
    globalThis.browserMenuTest = {};
    dialog.showMessageBox = async (options) => {
      const test = globalThis.browserMenuTest;
      if (options.type === 'question') {
        test.confirmed = Boolean(
          options.detail && options.cancelId === 1 && options.defaultId === 1
        );
        return { response: test.response, checkboxChecked: false };
      }
      test.notice = options.type;
      return { response: 0, checkboxChecked: false };
    };
    shell.openExternal = async (url) => {
      globalThis.browserMenuTest.url = url;
    };
  });
  browser = await chromium.launchPersistentContext(join(root, 'browser-profile'), {
    headless: true,
    locale: 'zh-CN'
  });
  page = await browser.newPage();
  await page.goto(origin);
  return identity.ownerId;
}
async function close() {
  await browser?.close();
  browser = undefined;
  await desktop?.close();
  desktop = undefined;
}
async function menu(action, response = 0) {
  await desktop.evaluate(
    ({ Menu }, { action, response }) => {
      globalThis.browserMenuTest = { response };
      Menu.getApplicationMenu()
        .getMenuItemById('browser-' + action)
        .click();
    },
    { action, response }
  );
  for (let i = 0; i < 100; i++) {
    const result = await desktop.evaluate(() => globalThis.browserMenuTest);
    assert.notEqual(result.notice, 'warning', 'host operation failed');
    if (result.confirmed && (response === 1 || result.url || result.notice === 'info'))
      return result.url;
    await delay(100);
  }
  throw new Error('native menu action timed out');
}
async function request(path, body, client = page) {
  return client.evaluate(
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
      return { status: response.status, data: await response.json() };
    },
    { path, body }
  );
}
// Cookies are shared by ports. Exercise a real second listener and replay everything
// it receives against the exact authorized Host and Origin, outside browser CORS.
async function verifyPortIsolation() {
  let stolenCookie;
  const peer = createServer((req, res) => {
    stolenCookie = req.headers.cookie;
    assert.equal(req.headers['x-keeco-browser-proof'], undefined);
    res.end('isolated listener');
  });
  await new Promise((done) => peer.listen(0, '127.0.0.1', done));
  const probe = await browser.newPage();
  try {
    const peerURL = new URL(origin);
    peerURL.port = String(peer.address().port);
    peerURL.pathname = '/api/probe';
    await probe.goto(peerURL.href);
    assert.ok(stolenCookie, 'second port actually received the HttpOnly cookie');
    const replay = await new Promise((done, reject) => {
      get(
        hostOrigin + '/api/v1/me',
        {
          headers: { host: new URL(origin).host, origin, cookie: stolenCookie }
        },
        (response) => {
          response.resume();
          done(response.statusCode);
        }
      ).on('error', reject);
    });
    assert.equal(replay, 401, 'cookie replay must not identify an owner');
    const endpoint = '/api/v1/interactions/view';
    const ws = await page.evaluate(async (endpoint) => {
      const url = new URL(endpoint, location.href);
      url.protocol = 'ws:';
      const cache = await caches.open('keeco-local-browser-grant-v1');
      const proof = await (await cache.match('/.keeco/browser-origin-proof')).text();
      const protocol = 'keeco.interaction-view.v1';
      const connect = (protocols) =>
        new Promise((resolve) => {
          const socket = new WebSocket(url, protocols);
          socket.onopen = () => {
            resolve(socket.protocol);
            socket.close();
          };
          socket.onerror = () => resolve(false);
        });
      return [await connect([protocol]), await connect([protocol, 'keeco-browser-proof.' + proof])];
    }, endpoint);
    assert.deepEqual(ws, [false, 'keeco.interaction-view.v1']);
    console.log(
      'Peer port cookie replay denied; authenticated WebSocket negotiated its normal protocol.'
    );
  } finally {
    await probe.close();
    await new Promise((done) => peer.close(done));
  }
}
const control = '/api/v1/auth/browser/';
async function exchange(url, requestOrigin = origin) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      hostOrigin + control + 'exchange',
      {
        method: 'POST',
        headers: {
          host: new URL(origin).host,
          origin: requestOrigin,
          'x-keeco-browser-ticket': new URL(url).hash.slice(1)
        }
      },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      }
    );
    req.on('error', reject);
    req.end();
  });
}
async function open(url) {
  assert.ok(new URL(url).origin === origin && new URL(url).pathname === '/local-browser-access');
  await page.goto(url, { waitUntil: 'commit' });
  await page.waitForURL((u) => u.origin === origin && u.pathname === '/' && !u.hash);
}
const projects = '/api/v1/projects';
const record = { name: '浏览器授权验收项目', commandKey: 'browser-access-test' };
try {
  const owner = await launch();
  const guidance = () =>
    page.getByText('在 KeeCo 桌面应用的 KeeCo 菜单中选择“授权并在浏览器打开”。', { exact: true });
  await guidance().waitFor();
  await page.setViewportSize({ width: 375, height: 720 });
  assert.ok(await guidance().isVisible());
  assert.ok(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth
    )
  );
  assert.equal((await request(projects)).status, 401);
  await menu('authorize', 1);
  assert.equal((await request(projects)).status, 401);
  const link = await menu('authorize');
  assert.equal(await exchange(link, 'https://untrusted.invalid'), 403);
  await open(link);
  assert.equal(await exchange(link), 403);
  assert.equal((await request('/api/v1/me')).data.ownerId, owner);
  await verifyPortIsolation();
  for (const action of ['authorize', 'revoke'])
    assert.equal((await request(control + action, {})).status, 403);
  assert.equal((await browser.request.get(hostOrigin + '/api/v1/me')).status(), 401);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(origin + '/session?navigation=projects');
  const welcome = page.getByRole('dialog').filter({ has: page.locator('.personal-welcome') });
  await page.addLocatorHandler(welcome, () =>
    welcome.getByRole('button', { name: /close|关闭/i }).click()
  );
  await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: '项目名称' }).fill(record.name);
  await dialog.getByRole('button', { name: '创建项目', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText(record.name, { exact: true }).first().waitFor({ timeout: 60_000 });
  const listed = await request(projects);
  assert.equal(listed.status, 200);
  const matches = listed.data.projects.filter((project) => project.name === record.name);
  assert.equal(matches.length, 1);
  const id = matches[0].id;
  assert.ok(id);
  const shared = await checkSharedProjectFile(id, request, (path, body) =>
    request(path, body, hostPage)
  );
  console.log(
    'Browser created and desktop edited the same file; a stale browser write was refused.'
  );
  for (const [editorPage, next] of [
    [hostPage, 'saved-from-desktop'],
    [page, 'saved-from-browser']
  ]) {
    await editorPage.goto(new URL('/session?project=' + id + '&tab=files', editorPage.url()).href);
    const name = shared.file.path;
    await editorPage
      .getByRole('tree', { name: '项目文件' })
      .getByText(name, { exact: true })
      .click({ timeout: 15000 });
    const editor = editorPage.locator('.workspace-file-editor:visible .monaco-editor');
    await editor
      .getByText(shared.text.trim(), { exact: false })
      .first()
      .waitFor({ timeout: 15000 });
    await editor.click();
    await editorPage.keyboard.press('ControlOrMeta+A');
    await editorPage.keyboard.type(next);
    const [saved] = await Promise.all([
      editorPage.waitForResponse(
        (r) => new URL(r.url()).pathname === projects + '/' + id + '/files/write'
      ),
      editorPage.getByRole('button', { name: '保存', exact: true }).click()
    ]);
    assert.equal(saved.status(), 200);
    const { file } = await saved.json();
    assert.equal(file.version, shared.file.version + 1);
    shared.file = file;
    shared.text = next;
    const other = await request(shared.entry, undefined, editorPage === page ? hostPage : page);
    assert.deepEqual(other.data.file, file);
    assert.equal(other.data.text, next);
  }
  console.log('Both editors opened and saved the same SQLite file in turn.');
  console.log('First authorization, owner, project creation, origin and replay checks passed.');
  await close();
  assert.equal(await launch(), owner);
  const path = projects + '/' + id;
  await page.goto(origin + '/session?navigation=projects');
  await page.getByText(record.name, { exact: true }).first().waitFor();
  const reopened = await request(shared.entry);
  assert.deepEqual(reopened.data.file, shared.file);
  assert.equal(reopened.data.text, shared.text);
  const restored = await request(path);
  assert.equal(restored.status, 200);
  assert.equal(restored.data.project.id, id);
  assert.equal(restored.data.project.name, record.name);
  const pending = await menu('authorize');
  await menu('revoke');
  assert.equal(await exchange(pending), 403);
  for (const result of [
    await request('/api/v1/me'),
    await request(shared.entry),
    await request(path),
    await request(projects, record)
  ])
    assert.equal(result.status, 401);
  await page.reload();
  await guidance().waitFor();
  assert.equal((await hostPage.context().request.get(hostOrigin + path)).status(), 200);
  await close();
  assert.equal(await launch(), owner);
  assert.equal((await request(path)).status, 401);
  await open(await menu('authorize'));
  assert.equal((await request(path)).data.project.id, id);
  console.log(
    'Full restart retained the project and authorization. Revocation denied reads and writes across restart; desktop and re-authorization retained the same project.'
  );
} finally {
  try {
    await close();
  } finally {
    await rm(root, { recursive: true, force: true });
    if (process.platform === 'darwin') {
      const tag = createHash('sha256').update(data).digest('hex').slice(0, 16);
      const cleaned = spawnSync('security', [
        'delete-generic-password',
        '-s',
        `KeeCo Acceptance ${tag} Safe Storage`
      ]);
      assert.ok([0, 44].includes(cleaned.status), 'isolated keychain cleanup');
    }
  }
}
