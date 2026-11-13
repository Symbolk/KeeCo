import { checkSharedProjectFile } from './project-file-contract.mjs';
// Web and desktop open the same isolated local application without an approval flow.
// SQLite, attachments, browser profiles and keychain entries are disposable.
/* global location, WebSocket */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron, chromium } from 'playwright';
import { desktopOwner } from './desktop-owner.mjs';

// TypeScript does not emit the CommonJS preload. Use the current source just as dev.ts does.
await copyFile(resolve('apps/desktop/src/preload.cjs'), resolve('apps/desktop/dist/preload.cjs'));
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
  await hostPage.waitForFunction(() => globalThis.keecoHost?.version === 1);
  hostOrigin = new URL(hostPage.url()).origin;
  origin = hostOrigin;
  const { identity } = await desktopOwner(hostPage, hostOrigin, 'keeco_desktop_acceptance');
  await desktop.evaluate(({ shell }) => {
    globalThis.browserMenuTest = {};
    shell.openExternal = async (url) => {
      globalThis.browserMenuTest.url = url;
    };
  });
  browser = await chromium.launchPersistentContext(join(root, 'browser-profile'), {
    headless: true,
    locale: 'zh-CN'
  });
  page = await browser.newPage();
  await page.goto(origin + '/files');
  await page.waitForFunction(async () => (await fetch('/api/v1/me')).ok, undefined, {
    polling: 250
  });
  assert.equal(new URL(page.url()).pathname, '/files');
  const browserIdentity = await request('/api/v1/me');
  assert.equal(browserIdentity.status, 200, JSON.stringify(browserIdentity.data));
  assert.equal(browserIdentity.data.ownerId, identity.ownerId);
  return identity.ownerId;
}
async function close() {
  await browser?.close();
  browser = undefined;
  await desktop?.close();
  desktop = undefined;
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
async function verifyOrdinaryWebSocket() {
  const result = await page.evaluate(async () => {
    const url = new URL('/api/v1/interactions/view', location.href);
    url.protocol = 'ws:';
    return new Promise((resolve) => {
      const socket = new WebSocket(url, 'keeco.interaction-view.v1');
      socket.onopen = () => {
        resolve(socket.protocol);
        socket.close();
      };
      socket.onerror = () => resolve(false);
    });
  });
  assert.equal(result, 'keeco.interaction-view.v1');
}
const projects = '/api/v1/projects';
const record = { name: 'Web 与桌面共享验收项目', commandKey: 'local-ui-test' };
try {
  const owner = await launch();
  assert.equal((await request(projects)).status, 200);
  await verifyOrdinaryWebSocket();
  await desktop.evaluate(({ Menu }) => {
    Menu.getApplicationMenu().getMenuItemById('browser-open').click();
  });
  for (let i = 0; i < 100; i++) {
    if (await desktop.evaluate(() => globalThis.browserMenuTest.url)) break;
    await delay(100);
  }
  assert.equal(await desktop.evaluate(() => globalThis.browserMenuTest.url), origin);
  const fresh = await browser.browser().newContext({ locale: 'zh-CN', serviceWorkers: 'block' });
  try {
    const preview = await fresh.newPage();
    await preview.goto(origin + '/files');
    await preview.waitForFunction(async () => (await fetch('/api/v1/me')).ok, undefined, {
      polling: 250
    });
    assert.equal((await request('/api/v1/me', undefined, preview)).data.ownerId, owner);
    assert.equal(new URL(preview.url()).pathname, '/files');
  } finally {
    await fresh.close();
  }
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
    await editor.locator('.native-edit-context, textarea.inputarea').first().focus();
    await editorPage.keyboard.press('ControlOrMeta+A');
    await editorPage.keyboard.insertText(next);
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
  console.log(
    'Direct Web entry, fresh preview without service workers, shared owner and ordinary WebSocket passed.'
  );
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
  console.log('Full restart retained the same owner, project and shared file in both UIs.');
} catch (error) {
  await hostPage
    ?.screenshot({ path: join(tmpdir(), 'keeco-local-ui-desktop-failure.png') })
    .catch(() => {});
  await page
    ?.screenshot({ path: join(tmpdir(), 'keeco-local-ui-web-failure.png') })
    .catch(() => {});
  throw error;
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
