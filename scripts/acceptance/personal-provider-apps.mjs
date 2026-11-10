// Real isolated host/UI/API; protocol fixture only, never a claim of external OAuth.
/* global document, innerWidth */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
const { startPersonalLocal } = await import(
  pathToFileURL(resolve('apps/api/dist/local-entry.js')).href
);
const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-personal-apps-')));
const evidence = resolve(process.argv[2] || '.local/identity-connector-personal-apps/browser');
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  checks: [],
  pageErrors: [],
  unverified: [
    'Real GitHub/Feishu OAuth and device identity migration. Only a declared local secret-input protocol fixture is used.'
  ]
};
let host, browser, page;
try {
  await mkdir(evidence, { recursive: true });
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  const config = configSchema.parse({
    server: { host: '127.0.0.1', port },
    identity: {
      mode: 'local-default',
      localOrigin: origin,
      cookieName: `personal_apps_${process.pid}`
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' },
    dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
  });
  const start = async () => {
    host = await startPersonalLocal(config, {
      admissionRuns: true,
      hostKey: {
        id: 'personal-apps-acceptance',
        state: async () => 'available',
        current: async () => ({ keyId: 'personal-apps-acceptance', key }),
        historical: async () => null,
        close: async () => {}
      }
    });
    host.runtime.context.connections.provider({
      id: 'personal-protocol-fixture',
      title: '个人连接验收',
      appTypes: ['personal'],
      clientTypes: ['public'],
      authMethods: ['secret-input'],
      scopes: {},
      endpoints: { origins: [] },
      hooks: {}
    });
    host.runtime.context.connections.connector({
      id: 'personal-protocol-fixture',
      provider: 'personal-protocol-fixture',
      version: '1.0.0',
      operations: [],
      invoke: async () => {
        throw new Error('Not part of this acceptance');
      }
    });
  };
  await start();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    extraHTTPHeaders: { origin }
  });
  const boot = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    data: {},
    headers: {
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    }
  });
  assert.equal(boot.status(), 200);
  page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  const catalog = await context.request.get(`${origin}/api/v1/connections/providers`);
  assert.equal(catalog.status(), 200);
  const provider = (await catalog.json()).providers.find(
    (p) => p.providerId === 'personal-protocol-fixture'
  );
  assert.deepEqual(provider.personalAppClientTypes, ['public']);
  report.checks.push(
    'real host catalog exposes personal public registration without an enterprise'
  );
  await page.goto(`${origin}/profile/connections`);
  const catalogSection = page.locator('section[aria-label="可连接的服务"]');
  const providerRow = catalogSection.getByRole('listitem').filter({ hasText: '个人连接验收' });
  const savedBodies = [];
  await page.route('**/api/v1/connections/apps*', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    savedBodies.push(route.request().postDataJSON());
    if (savedBodies.length === 1)
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'isolated_failure', message: '隔离验收：登记暂不可用' }
        })
      });
    return route.continue();
  });
  await providerRow.getByRole('button', { name: '连接', exact: true }).click();
  const selection = page.getByRole('dialog', { name: '连接 个人连接验收', exact: true });
  const clientId = selection.getByRole('textbox', { name: '客户端 ID', exact: true });
  await clientId.fill('personal-app-acceptance');
  await clientId.press('Enter');
  await selection.getByRole('alert').waitFor();
  assert.equal(await clientId.inputValue(), 'personal-app-acceptance');
  const firstBegin = page
    .waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/connections/attempts'
    )
    .catch(() => null);
  await clientId.press('Enter');
  const firstBody = (await firstBegin).postDataJSON();
  assert.ok(firstBody.appId);
  const secretField = page.getByLabel('访问令牌', { exact: true });
  await secretField.waitFor();
  await page.screenshot({ path: join(evidence, 'authorization-form.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await selection.waitFor({ state: 'hidden' });
  await page.unroute('**/api/v1/connections/apps*');
  report.checks.push(
    'keyboard save failure preserves draft; retry writes real app; full pending API view renders secret-input form'
  );
  const listed = await context.request.get(`${origin}/api/v1/connections/apps`);
  assert.equal(listed.status(), 200);
  const app = (await listed.json()).apps.find((a) => a.appId === firstBody.appId);
  assert.ok(app);
  assert.equal(app.clientId, 'personal-app-acceptance');
  for (const field of ['owner', 'ownerId', 'clientSecret', 'secretRef'])
    assert.equal(field in app, false);
  for (const body of savedBodies) {
    assert.equal(body.appType, 'personal');
    assert.equal('owner' in body, false);
  }
  // Restart the actual host against this same isolated SQLite root and key.
  await page.goto('about:blank');
  await host.close();
  host = undefined;
  await start();
  const restarted = await context.request.get(`${origin}/api/v1/connections/apps`);
  assert.equal(restarted.status(), 200);
  assert.ok((await restarted.json()).apps.some((a) => a.appId === app.appId));
  await page.goto(`${origin}/profile/connections`);
  await providerRow.getByRole('button', { name: '连接', exact: true }).click();
  const choice = selection.getByRole('radio', { name: /personal-app-acceptance/ });
  await choice.waitFor();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForFunction(() => {
      const box = document.querySelector('[role="dialog"]')?.getBoundingClientRect();
      return box && box.x >= 0 && box.right <= innerWidth + 1;
    });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true
    );
    await page.screenshot({ path: join(evidence, `narrow-${width}.png`), animations: 'disabled' });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await choice.check();
  const secondBegin = page
    .waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/connections/attempts'
    )
    .catch(() => null);
  await selection.getByRole('button', { name: '连接', exact: true }).click();
  assert.equal((await secondBegin).postDataJSON().appId, app.appId);
  await secretField.fill('isolated-protocol-token');
  const completion = page
    .waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        /\/attempts\/[^/]+\/continue$/.test(new URL(r.url()).pathname)
    )
    .catch(() => null);
  const submitConnection = page
    .locator('.generic-connection-dialog')
    .getByRole('button', { name: '连接', exact: true });
  await submitConnection.focus();
  await submitConnection.press('Enter');
  const completedResponse = await completion;
  assert.ok(completedResponse, 'authorization submission must reach the real continue API');
  assert.equal(completedResponse.status(), 200);
  const completed = await completedResponse.json();
  assert.equal(completed.completed, true);
  assert.equal(completed.connection.appId, app.appId);
  await page.getByRole('button', { name: '完成', exact: true }).click();
  report.checks.push(
    'host restart retains owner/application; real UI selects same app and creates isolated protocol connection; 390/320px fit'
  );
  const connectedRow = page
    .locator('section[aria-label="已连接的服务"]')
    .getByRole('listitem')
    .filter({ hasText: '个人连接验收' });
  await connectedRow.waitFor();
  const reauth = page
    .waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/connections/attempts'
    )
    .catch(() => null);
  await connectedRow.getByRole('button', { name: '重新授权', exact: true }).click();
  const reauthBody = (await reauth).postDataJSON();
  assert.equal(reauthBody.connectionId, completed.connection.connectionId);
  assert.equal(reauthBody.appId, app.appId);
  await secretField.waitFor();
  await page.keyboard.press('Escape');
  await providerRow.getByRole('button', { name: '添加连接', exact: true }).click();
  await choice.waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.provider-app-selection').waitFor({ state: 'hidden' });
  await page.screenshot({ path: join(evidence, 'connected.png'), animations: 'disabled' });
  report.checks.push(
    'reauthorization retains connection/app binding and already-connected provider still offers add connection'
  );
  // Session-continuity first batch: use this same isolated real connection.
  await page.getByRole('navigation', { name: '设置分类' }).waitFor();
  await page.route('**/api/v1/connections', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'isolated_failure' })
    })
  );
  await page.reload();
  await page.getByText('服务连接暂时无法加载。', { exact: true }).waitFor({ timeout: 45000 });
  assert.equal(await page.getByText('还没有连接任何服务。', { exact: true }).count(), 0);
  await page.screenshot({
    path: join(evidence, 'connection-read-failure.png'),
    animations: 'disabled'
  });
  await page.unroute('**/api/v1/connections');
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await connectedRow.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  let disconnectRequests = 0;
  const disconnectPath = '**/api/v1/connections/' + completed.connection.connectionId;
  await page.route(disconnectPath, (route) => {
    disconnectRequests++;
    return disconnectRequests === 1
      ? route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'isolated_failure' })
        })
      : route.continue();
  });
  const disconnect = connectedRow.getByRole('button', { name: '断开', exact: true });
  await disconnect.focus();
  await disconnect.press('Enter');
  const confirmation = page.getByRole('dialog', { name: '断开服务连接', exact: true });
  await confirmation.waitFor();
  assert.equal(disconnectRequests, 0);
  await confirmation.getByRole('button', { name: '取消', exact: true }).click();
  await confirmation.waitFor({ state: 'hidden' });
  assert.equal(disconnectRequests, 0);
  await disconnect.click();
  await confirmation.getByRole('button', { name: '确认断开', exact: true }).click();
  await confirmation.getByText('断开失败，请重试。', { exact: true }).waitFor();
  await page.screenshot({
    path: join(evidence, 'disconnect-failure-390.png'),
    animations: 'disabled'
  });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    true
  );
  const confirm = confirmation.getByRole('button', { name: '确认断开', exact: true });
  await confirm.focus();
  await confirm.press('Enter');
  await page.getByText('断开请求已提交', { exact: true }).waitFor();
  await page.reload();
  await connectedRow.getByText('已断开', { exact: true }).waitFor();
  await page.unroute(disconnectPath);
  report.checks.push(
    'settings frame retained; read failure is not empty; 390px keyboard disconnect confirms, preserves failure, retries real API and survives reload'
  );
  const pairingCommands = [];
  page.on('request', (request) => {
    if (/\/lan\/(prepare|invite|decide)$/.test(new URL(request.url()).pathname))
      pairingCommands.push(request.url());
  });
  await page.goto(`${origin}/profile`);
  await page.locator('.connection-card-page').waitFor();
  await page.screenshot({ path: join(evidence, 'local-account-390.png'), animations: 'disabled' });
  assert.equal(await page.getByText('账号 ID', { exact: true }).count(), 0);
  assert.equal(await page.locator('.profile-overview-person').count(), 0);
  assert.deepEqual(pairingCommands, []);
  report.checks.push('local account view does not expose account ID or start pairing');
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  if (page) await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
