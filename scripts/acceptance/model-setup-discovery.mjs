/* global document, window */
// Real local-owner host and shared UI; isolated SQLite, attachments, cookie and key.
// Discovery and verification use the existing authorized real-model gateway, without substitutes.
// Native installation is a separate acceptance boundary.
import { acceptancePath } from './acceptance-location.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { openConnectedCodingModel } from './connected-coding-model.ts';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-model-discovery-')));
const evidence = resolve(process.argv[2] || '.local/model-setup-discovery');
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  checks: [],
  pageErrors: []
};
let host, browser, page, provider;
try {
  await mkdir(evidence, { recursive: true });
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { host: '127.0.0.1', port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `model_discovery_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'model-cards-acceptance',
        state: async () => 'available',
        current: async () => ({ keyId: 'model-cards-acceptance', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const bootstrap = await context.request.post(`${origin}/api/v1/auth/local-host`, {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(bootstrap.status(), 200);
  const me = await (await context.request.get(`${origin}/api/v1/me`)).json();
  assert.equal(me.kind, 'local-owner');
  for (const field of ['accountId', 'email', 'displayName']) assert.equal(field in me, false);
  const connection = await (
    await context.request.get(`${origin}/api/v1/account/connection`)
  ).json();
  assert.equal(connection.mode, 'local');
  assert.deepEqual(connection.connections, []);
  report.checks.push('real local owner has no account fields or remote connections');
  page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.setDefaultTimeout(30_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.waitForTimeout(250);
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '个人使用', exact: true }).click();
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.getByRole('button', { name: '加载模型', exact: true }).click();
  await page.getByText('请填写 API 地址', { exact: true }).waitFor();
  const api = async (path) => {
    const response = await context.request.get(origin + path);
    assert.equal(response.status(), 200);
    return response.json();
  };
  assert.equal((await api('/api/self/v1/maas/providers')).data.length, 0);
  report.checks.push('invalid fields do not persist a provider');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.waitForTimeout(250);
    await page.goto(origin + '/welcome', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: '个人使用', exact: true }).click();
    await page.getByRole('button', { name: '配置模型', exact: true }).click();
    await page.getByLabel('API 地址', { exact: true }).fill('https://example.test/v1');
    await page.getByLabel('API Key', { exact: true }).fill('unsaved-ui-draft');
    await page.getByLabel('API Key', { exact: true }).blur();
    await page.getByText('请填写 API 地址', { exact: true }).waitFor({ state: 'hidden' });
    await page.screenshot({ path: join(evidence, `form-${width}.png`), animations: 'disabled' });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
    );
  }
  report.uiPassed = true;
  provider = await openConnectedCodingModel(
    acceptancePath(),
    process.argv[3] ?? 'sophnet/qwen3.7-max',
    { maxOutputTokens: 256 }
  );
  report.model = provider.model.modelId;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.waitForTimeout(250);
  await page.goto(origin + '/welcome', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '个人使用', exact: true }).click();
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.getByLabel('API 地址', { exact: true }).fill(provider.baseUrl);
  await page.getByLabel('API Key', { exact: true }).fill(provider.apiKey);
  await page.getByRole('button', { name: '加载模型', exact: true }).click();
  const option = page
    .locator('.ant-select-item-option-content')
    .filter({ hasText: provider.model.modelId })
    .first();
  await option.waitFor();
  await page.screenshot({ path: join(evidence, 'loaded-models.png'), animations: 'disabled' });
  assert.equal(provider.calls.length, 0, 'loading metadata must not invoke a model');
  assert.equal((await api('/api/self/v1/maas/providers')).data.length, 1);
  assert.equal((await api('/api/self/v1/maas/models')).data.length, 0);
  assert.equal((await api('/api/self/v1/models/default')).available, false);
  await option.click();
  assert.equal(
    await page.getByLabel('默认模型（选填）', { exact: true }).inputValue(),
    provider.model.modelId
  );
  await page.getByRole('button', { name: '加载模型', exact: true }).click();
  await option.waitFor();
  await page.keyboard.press('Escape');
  assert.equal((await api('/api/self/v1/maas/providers')).data.length, 1);
  report.checks.push(
    'real authorized catalog loaded; no inference/default mutation; reload reuses provider'
  );
  await page.getByRole('button', { name: '上一步', exact: true }).click();
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  assert.equal(
    await page.getByLabel('默认模型（选填）', { exact: true }).inputValue(),
    provider.model.modelId
  );
  await page.getByRole('button', { name: '验证并开始使用', exact: true }).click();
  await page
    .getByRole('heading', { name: '准备好了，开始使用 KeeCo', exact: true })
    .waitFor({ timeout: 60000 });
  const defaults = await api('/api/self/v1/models/default');
  assert.equal(defaults.available, true);
  assert.equal((await api('/api/self/v1/maas/providers')).data.length, 1);
  assert.equal((await api('/api/self/v1/maas/models')).data.length, 1);
  report.calls = provider.calls;
  report.modelCalls = provider.calls.length;
  report.realModel = true;
  assert.ok(provider.calls.length > 0);
  report.checks.push('selected model verified through real gateway and saved as default');
  await page.screenshot({ path: join(evidence, 'verified.png'), animations: 'disabled' });
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error?.stack || error);
  console.error(report.error);
  if (page) {
    report.failureText = await page
      .locator('body')
      .innerText()
      .catch(() => 'unavailable');
    await page.screenshot({ path: join(evidence, 'failure.png'), timeout: 5000 }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await provider?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
