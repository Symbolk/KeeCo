// Isolated current-workspace browser acceptance; never uses the daily database.
/* global window, Event, document, innerWidth -- Only inside Playwright browser callbacks. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-home-control-'));
const evidence = resolve('.local/companion-home-control');
const report = { passed: false, cleaned: false, checks: [], realModel: false };
let host, browser, page;
await mkdir(evidence, { recursive: true });
try {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`,
    key = randomBytes(32),
    cookieName = `home_control_${randomBytes(6).toString('hex')}`;
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-home-control',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-home-control', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-home-control' });
  const catalog = host.runtime.context.personalLocalModelCatalog.catalog;
  const providerId = newEntityId(),
    modelId = newEntityId();
  await catalog.createProvider({
    id: providerId,
    tenantId: login.tenantId,
    providerKey: 'isolated',
    name: '验收模型',
    baseUrl: 'http://127.0.0.1:1',
    credentialRef: new ProviderCredentialResolver(await host.secrets.box()).seal('fixture-only'),
    rpmLimit: null,
    tpmLimit: null,
    spendLimitMicros: null,
    status: 'active',
    ownerUserId: null
  });
  await catalog.createModel({
    id: modelId,
    tenantId: login.tenantId,
    providerId,
    ownerUserId: null,
    modelId: 'isolated-model',
    legacyModelIds: [],
    upstreamModelId: 'isolated-model',
    upstreamModelName: null,
    baseModelName: null,
    name: '隔离验收模型',
    modelVendor: null,
    modelTypes: ['chat'],
    modelFeatures: [],
    protocolCapabilities: null,
    webSearchEnabled: false,
    contextLength: 128000,
    maxOutputTokens: 16000,
    modelSource: null,
    pricing: null,
    status: 'enabled'
  });
  await catalog.createManualRoute({
    tenantId: login.tenantId,
    modelCatalogId: modelId,
    providerId,
    upstreamModelId: 'isolated-model',
    priority: 100,
    weight: 100,
    complianceTags: [],
    protocolCapabilities: null,
    protocol: 'openai.chat',
    status: 'enabled'
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.equal(response.status(), 200, `${path}: ${await response.text()}`);
    return response.json();
  };
  await api('/api/self/v1/models/default', { defaultModelId: 'isolated-model' });
  page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(origin);
  const onboarding = page.getByRole('dialog', { name: '开始使用 KeeCo' });
  await onboarding.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
  if (await onboarding.isVisible())
    await onboarding.getByRole('button', { name: '先看看工作台' }).click();
  const home = page.getByRole('region', { name: '首页', exact: true });
  await home.getByRole('heading', { name: '日程与待办', exact: true }).waitFor();
  assert.equal((await api('/api/v1/personal-companion')).companion, null);
  report.checks.push('opening home does not create a companion or invoke a model');
  const composer = page
    .locator('.agent-home-composer [contenteditable=true], .agent-home-composer textarea')
    .first();
  await composer.fill('先保留这段首页输入');
  await composer.focus();
  const todo = await api('/api/v1/personal-todos', {
    title: '其他设备新增的安排',
    commandKey: 'isolated-home-control-todo'
  });
  await page.evaluate(() => {
    for (let i = 0; i < 12; i++) window.dispatchEvent(new Event('keeco-projects-changed'));
  });
  await home.getByRole('checkbox', { name: '其他设备新增的安排' }).waitFor();
  assert.equal(
    await composer.inputValue().catch(() => composer.textContent()),
    '先保留这段首页输入'
  );
  assert.equal(await composer.evaluate((el) => el === document.activeElement), true);
  await api('/api/v1/personal-todos/' + todo.todo.id, {
    title: '没有本页事件的更新',
    completed: false,
    expectedRevision: todo.todo.revision
  });
  await home.getByRole('checkbox', { name: '没有本页事件的更新' }).waitFor({ timeout: 40000 });
  report.checks.push(
    'event and bounded fallback reads receive real owner changes while preserving draft and focus'
  );
  await page.screenshot({ path: join(evidence, 'desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await composer.focus();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: join(evidence, 'narrow.png') });
  let fail = true;
  await context.route('**/api/v1/personal-companion', (route) => {
    if (fail && route.request().method() === 'POST')
      return route.fulfill({
        status: 503,
        json: { error: { code: 'unavailable', message: '分身暂不可用' } }
      });
    return route.continue();
  });
  await composer.fill('首页发送验收内容');
  const refused = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/personal-companion') && r.request().method() === 'POST'
  );
  await page.getByRole('button', { name: '发送', exact: true }).click();
  assert.equal((await refused).status(), 503);
  await page.locator('.sess-notice[role=alert]').waitFor();
  assert.equal((await api('/api/v1/personal-companion')).companion, null);
  assert.equal(await composer.inputValue().catch(() => composer.textContent()), '首页发送验收内容');
  fail = false;
  const accepted = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/session-inputs') && r.request().method() === 'POST'
  );
  await page.getByRole('button', { name: '发送', exact: true }).focus();
  await page.keyboard.press('Enter');
  const response = await accepted;
  assert.equal(response.status(), 202);
  const receipt = await response.json();
  const companion = (await api('/api/v1/personal-companion')).companion;
  assert.equal(receipt.sessionId, companion.sessionId);
  await page.waitForURL(origin + '/session/' + companion.sessionId);
  report.checks.push(
    'failed resolution preserves draft; keyboard retry admits input to the actual singleton session'
  );
  await page.goto(origin);
  await page.getByRole('button', { name: '展开导航', exact: true }).click();
  await page.getByRole('link', { name: '新会话', exact: true }).click();
  assert.equal((await api('/api/v1/personal-companion')).companion.sessionId, companion.sessionId);
  report.checks.push('explicit new-conversation entry remains available; 390px keyboard path fits');
  report.passed = true;
} catch (error) {
  report.error = String(error);
  if (page) {
    report.page = (await page.locator('body').innerText()).slice(-6000);
    await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
}
