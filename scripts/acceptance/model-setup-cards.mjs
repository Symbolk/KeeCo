/* global document, localStorage, window, StorageEvent, requestAnimationFrame */
// Real local-owner host and shared UI; isolated SQLite, attachments, cookie and key.
// No model calls or substitutes. Native installation is a separate acceptance boundary.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { createServer as createViteServer } from 'vite';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-model-cards-')));
const evidence = resolve(process.argv[2] || '.local/model-setup-cards/browser');
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  checks: [],
  pageErrors: []
};
let host, browser, page, vite;
try {
  await mkdir(evidence, { recursive: true });
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const clientConfig = join(root, 'client.yaml');
  await writeFile(
    clientConfig,
    JSON.stringify({
      server: { host: '127.0.0.1', port },
      personal: { dataRoot: join(root, 'data') },
      identity: { localOrigin: origin }
    })
  );
  process.env.KEECO_DEV_API_CONFIG = clientConfig;
  vite = await createViteServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }
  });
  await vite.listen();
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { host: '127.0.0.1', port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `model_cards_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: vite.resolvedUrls.local[0].replace(/\/$/, '') } }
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
  page.setDefaultTimeout(15_000);
  const screenshot = async (name) => {
    if (await page.getByRole('dialog').count()) {
      await page.locator('.ant-modal:not(.ant-zoom-appear):not(.ant-zoom-enter)').waitFor();
      await page
        .getByRole('dialog')
        .evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
        );
    }
    await page.screenshot({ path: join(evidence, `${name}.png`), animations: 'disabled' });
    const sizes = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      return {
        pageWidth: document.documentElement.clientWidth,
        pageScroll: document.documentElement.scrollWidth,
        dialogWidth: dialog?.clientWidth,
        dialogScroll: dialog?.scrollWidth
      };
    });
    assert.ok(sizes.pageScroll <= sizes.pageWidth + 1, name);
    if (sizes.dialogWidth) assert.ok(sizes.dialogScroll <= sizes.dialogWidth + 1, name);
    report.checks.push({ name, ...sizes });
  };
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/`, { waitUntil: 'networkidle' });
  await screenshot('initial-state');
  report.initialDefault = await (
    await context.request.get(`${origin}/api/self/v1/models/default`)
  ).json();
  report.initialText = await page.locator('body').innerText();
  await page.getByRole('button', { name: '个人使用', exact: true }).waitFor();
  await screenshot('initial-cards');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.sess-model-recovery').count(), 0);
  const input = page.getByRole('textbox', { name: '消息输入', exact: true });
  await input.fill('保留这份尚未发送的草稿');
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await input.inputValue(), '保留这份尚未发送的草稿');
  await screenshot('homepage');
  report.checks.push(
    'automatic guide only once; homepage has no recovery banner; draft survives reload'
  );
  for (const mode of ['light', 'dark']) {
    await page.evaluate((value) => {
      localStorage.setItem('tlaic.app.themeMode', value);
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'tlaic.app.themeMode', newValue: value })
      );
    }, mode);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const trigger = page.getByRole('button', { name: '配置模型与执行偏好', exact: true });
      await trigger.focus();
      await page.keyboard.press('Enter');
      const custom = page.getByRole('button', { name: '自定义供应商', exact: true });
      const more = page.getByRole('button', { name: '更多供应商', exact: true });
      const search = page.getByRole('searchbox', { name: '搜索模型或供应商' });
      await custom.waitFor();
      assert.equal(await search.count(), 0);
      const cards = page.locator('.provider-directory-quick > button');
      assert.equal(await cards.count(), 8);
      const boxes = await cards.evaluateAll((buttons) =>
        buttons.map((button) => {
          const { x, y, width, height } = button.getBoundingClientRect();
          return { x, y, width, height };
        })
      );
      for (let index = 0; index < 8; index += 2) {
        const [left, right] = boxes.slice(index, index + 2);
        assert.ok(Math.abs(left.y - right.y) < 2 && left.x < right.x);
        assert.ok(
          Math.abs(left.width - right.width) < 2 && Math.abs(left.height - boxes[0].height) < 2
        );
        if (index) assert.ok(left.y > boxes[index - 2].y);
      }
      await screenshot(`${mode}-${width}-providers`);
      if (mode === 'light') {
        await more.focus();
        await page.keyboard.press('Enter');
        await page.waitForURL('**/settings/models?tab=services&connect=directory');
        await page.getByRole('heading', { name: '供应商目录' }).waitFor();
        await search.waitFor();
        await search.fill('');
        await screenshot(`${mode}-${width}-directory`);
        await search.fill('not-a-listed-provider');
        await page.getByText('没有匹配的供应商', { exact: true }).waitFor();
        await search.fill('gemini');
        await page.getByRole('button', { name: 'Google Gemini', exact: true }).click();
        await page.waitForURL('**/settings/models?tab=services&connect=gemini');
        await page.getByLabel('API Key', { exact: true }).waitFor();
        assert.equal(await page.getByRole('radio').count(), 0);
        assert.equal(await page.getByRole('button', { name: '返回供应商目录' }).count(), 0);
        assert.equal(await page.getByRole('dialog').count(), 1);
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.getByRole('heading', { name: '供应商目录' }).waitFor();
        assert.equal(await search.inputValue(), 'gemini');
        await page.goBack();
        await trigger.click();
        await page.getByRole('button', { name: 'DeepSeek', exact: true }).click();
        await page.getByLabel('API Key', { exact: true }).waitFor();
        assert.equal(new URL(page.url()).pathname, '/');
        await page.getByRole('button', { name: '更换供应商' }).click();
      }
      await custom.click();
      await page.waitForURL('**/settings/models?tab=services&connect=custom');
      await page.getByRole('dialog', { name: '自定义供应商', exact: true }).waitFor();
      const address = page.getByRole('textbox', { name: 'API 地址', exact: true });
      await address.waitFor();
      assert.ok(await page.getByRole('radio', { name: 'Anthropic Messages' }).isVisible());
      await screenshot(`${mode}-${width}-form`);
      await address.fill('https://example.test/v1');
      await page.getByLabel('API Key', { exact: true }).fill('not-submitted-draft');
      await page.goBack();
      await input.waitFor();
      assert.equal(await input.inputValue(), '保留这份尚未发送的草稿');
    }
  }
  // Abort actual reads to exercise failure/retry; no invented catalog or model response.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route('**/api/**/models/default*', (route) => route.abort());
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page
    .getByRole('button', { name: '配置模型与执行偏好', exact: true })
    .filter({ hasText: '默认模型读取失败' })
    .waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: '配置模型与执行偏好', exact: true }).click();
  report.errorDialogText = await page.locator('body').innerText();
  await screenshot('error-open');
  await page.getByRole('dialog').getByText('默认模型读取失败，请重试。', { exact: true }).waitFor();
  await screenshot('read-error');
  await page.unroute('**/api/**/models/default*');
  await page.getByRole('dialog').getByRole('button', { name: '重试', exact: true }).click();
  await page.getByRole('button', { name: '自定义供应商', exact: true }).waitFor();
  report.checks.push('retry restores the provider directory after a read failure');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/settings/models?tab=services');
  await page.getByRole('heading', { name: '供应商目录', exact: true }).waitFor();
  await page.getByRole('button', { name: '自定义供应商', exact: true }).click();
  await page.getByLabel('连接名称', { exact: true }).fill('我的模型服务');
  await page.getByLabel('API 地址', { exact: true }).fill('https://example.test/v1');
  await page.getByLabel('API Key', { exact: true }).fill('isolated-storage-check-only');
  await page.getByRole('button', { name: '保存连接', exact: true }).click();
  await page.waitForURL('**/settings/models?tab=services');
  await page.reload();
  const service = page.getByRole('button', { name: /我的模型服务/ });
  await service.click();
  await page.getByRole('heading', { name: '我的模型服务', exact: true }).waitFor();
  await page.getByRole('button', { name: '编辑连接', exact: true }).click();
  await page.getByText('已加密保存', { exact: false }).waitFor();
  assert.equal(
    await page
      .getByRole('dialog')
      .locator('input')
      .evaluateAll((inputs) =>
        inputs.some((input) => input.value === 'isolated-storage-check-only')
      ),
    false
  );
  report.checks.push(
    'settings saves a connection, lists it after reload, and keeps its key masked when editing'
  );
  await page.keyboard.press('Escape');
  const accounts = await (await context.request.get(origin + '/api/self/v1/maas/providers')).json();
  const registered = accounts.data.find((item) => item.name === '我的模型服务');
  assert.ok(registered);
  // Register a catalog row via the real storage API; no upstream request is made.
  const registeredModel = await context.request.post(origin + '/api/self/v1/maas/models', {
    headers: { origin },
    data: {
      providerId: registered.id,
      modelId: 'model-card-preview',
      upstreamModelId: 'glm-5.3-flashx',
      name: 'glm-5.3-flashx',
      protocol: 'openai.chat',
      modelTypes: ['text']
    }
  });
  assert.ok(registeredModel.ok());
  await page.evaluate(() => {
    localStorage.setItem('tlaic.app.themeMode', 'light');
  });
  await page.goto(origin + '/settings/models');
  const model = page.getByRole('button', { name: '将 glm-5.3-flashx 设为默认' });
  await model.waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.ok(
    (await page.getByRole('listitem').filter({ has: model }).innerText()).includes('文本输入')
  );
  assert.ok(
    (await page.getByRole('listitem').filter({ has: model }).innerText()).includes('我的模型服务')
  );
  assert.equal(await page.getByRole('heading', { name: '会话默认模型' }).count(), 0);
  const usageNote = page.getByRole('tooltip').getByText('设为默认前会验证模型，并产生少量用量。');
  assert.equal(await usageNote.isVisible(), false);
  await screenshot('settings-default-model');
  await model.focus();
  await usageNote.waitFor();
  await page.goto(origin + '/settings/models?tab=services');
  const servicesPanel = page.getByRole('tabpanel', { name: '模型服务' });
  const sharedSearch = servicesPanel.getByRole('searchbox');
  await sharedSearch.waitFor();
  assert.equal(await sharedSearch.count(), 1);
  await sharedSearch.fill('glm-5.3-flashx');
  await service.waitFor();
  assert.equal(
    await servicesPanel.getByRole('button', { name: 'Google Gemini', exact: true }).count(),
    0
  );
  await sharedSearch.fill('gemini');
  await servicesPanel.getByRole('button', { name: 'Google Gemini', exact: true }).waitFor();
  assert.equal(await service.count(), 0);
  await sharedSearch.fill('');
  await service.click();
  await sharedSearch.fill('gemini');
  await servicesPanel.getByRole('button', { name: 'Google Gemini', exact: true }).waitFor();
  await page.getByRole('button', { name: '编辑连接', exact: true }).waitFor({ state: 'hidden' });
  await sharedSearch.fill('');
  await service.click();
  await page.getByRole('button', { name: '选择使用', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '选择默认模型', exact: true });
  await picker.getByRole('button', { name: '将 glm-5.3-flashx 设为默认' }).waitFor();
  await screenshot('default-model-picker');
  await picker.screenshot({
    path: join(evidence, 'default-model-detail.png'),
    animations: 'disabled'
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await screenshot('default-model-picker-mobile');
  report.checks.push(
    'registered chat model is selectable directly in settings and in the shared model picker'
  );
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error?.stack || error);
  console.error(report.error);
  if (page) {
    report.failureText = await page
      .locator('body')
      .innerText()
      .catch(() => 'page unavailable');
    await page.screenshot({ path: join(evidence, 'failure.png'), timeout: 5000 }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
