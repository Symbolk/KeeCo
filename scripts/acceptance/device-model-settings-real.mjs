/* global document, innerWidth */
// Actual application UI, isolated SQLite/attachments/cookies, existing authorized model gateway.
import { acceptancePath } from './acceptance-location.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
import { openConnectedCodingModel } from './connected-coding-model.ts';
if (process.argv.includes('--help')) {
  console.log(
    'Usage: node --import tsx scripts/acceptance/device-model-settings-real.mjs [evidence-directory] [authorized-model-name]\nRequires the current workspace UI on 5173 and an available authorized desktop model gateway. Uses isolated SQLite, attachments, cookies and real inference; cleans its own temporary data.'
  );
  process.exit(0);
}
const evidence = resolve(process.argv[2] ?? '.local/device-model-settings-real');
const root = await mkdtemp(join(tmpdir(), 'keeco-settings-real-'));
const report = { passed: false, cleaned: false, checks: [], errors: [], calls: [] };
let host, provider, browser, page;
await mkdir(evidence, { recursive: true });
try {
  const port = await allocateLoopbackPort(),
    origin = `http://127.0.0.1:${port}`,
    key = randomBytes(32),
    cookieName = `settings_${randomBytes(6).toString('hex')}`;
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
      hostKey: {
        id: 'isolated-settings',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-settings', key }),
        historical: async () => null,
        close: async () => {}
      },
      peerNetwork: {
        addresses: () => [
          {
            interfaceName: 'isolated-loopback',
            address: '127.0.0.1',
            family: 'IPv4',
            cidr: '127.0.0.1/8',
            internal: false,
            discoveryAvailable: false
          }
        ]
      }
    }
  );
  const login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-settings' });
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  context.setDefaultTimeout(30000);
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  page = await context.newPage();
  page.on('pageerror', (error) => report.errors.push(error.message));
  await page.goto(origin + '/profile/devices');
  await page.getByRole('button', { name: '连接设备', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '连接设备', exact: true });
  await dialog.getByLabel('这台设备的名称', { exact: true }).fill('旅行电脑');
  await dialog.getByRole('button', { name: '生成连接码', exact: true }).click();
  await dialog.getByRole('button', { name: '复制连接码', exact: true }).waitFor();
  assert.equal(await dialog.getByText(/网卡|端口|设备 ID|证书指纹/).count(), 0);
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(evidence, `connect-${width}.png`) });
  }
  await dialog.getByRole('button', { name: '作废连接码', exact: true }).click();
  await dialog.getByRole('button', { name: '生成连接码', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.reload();
  const status = await context.request.post(origin + '/api/v1/connectors/devices/lan/status', {
    headers: { origin },
    data: {}
  });
  assert.equal((await status.json()).device.label, '旅行电脑');
  report.checks.push(
    'automatic local connection setup, invitation cancellation, persisted device name, 1440/390/320 layout'
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(origin + '/settings/models?tab=services');
  await page.getByRole('heading', { name: '自行连接', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: '连接服务', exact: true }).count(), 1);
  assert.equal(await page.locator('.personal-model-settings input').count(), 0);
  await page.screenshot({ path: join(evidence, 'models-empty.png') });
  await page.getByRole('button', { name: '连接服务', exact: true }).click();
  await page.getByRole('button', { name: '自定义供应商', exact: true }).click();
  await page.getByRole('combobox', { name: '配置用途' }).click();
  await page
    .locator('.ant-select-item-option-content')
    .filter({ hasText: /^会话默认模型$/ })
    .click();
  provider = await openConnectedCodingModel(acceptancePath(), process.argv[3]);
  await page.getByLabel('API 地址', { exact: true }).fill(provider.baseUrl);
  await page.getByLabel('API Key', { exact: true }).fill(provider.apiKey);
  await page.getByRole('button', { name: '验证并开始使用', exact: true }).click();
  await page.waitForURL('**/settings/models?tab=services', { timeout: 90000 });
  await page.getByRole('heading', { name: '自行连接', exact: true }).waitFor();
  const before = await (await context.request.get(origin + '/api/self/v1/models/default')).json();
  assert.equal(before.available, true);
  assert.equal(before.modelAccessSource, 'self-connected');
  await page.reload();
  const after = await (await context.request.get(origin + '/api/self/v1/models/default')).json();
  assert.equal(after.defaultModelId, before.defaultModelId);
  await page.getByRole('button', { name: '更换', exact: true }).click();
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes('/api/self/v1/models/default') &&
      response.request().method() === 'POST' &&
      response.ok(),
    { timeout: 90000 }
  );
  await page.getByRole('button', { name: '重新验证', exact: true }).click();
  await saved;
  await page
    .getByRole('dialog', { name: '选择默认模型', exact: true })
    .waitFor({ state: 'hidden' });
  report.checks.push(
    'real model discovery and inference, saved default restored after reload, existing default revalidated'
  );
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(evidence, `models-${width}.png`) });
  }
  await page.locator('.personal-model-service-row').first().focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '编辑连接', exact: true }).click();
  await page.getByLabel('服务名称', { exact: true }).fill('日常使用');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('dialog', { name: '编辑连接', exact: true }).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '全部服务', exact: true }).click();
  await page.reload();
  await page.locator('.personal-model-service-row').filter({ hasText: '日常使用' }).waitFor();
  report.checks.push(
    'one empty connection entry, keyboard service detail, saved edit restored, no inline setup form'
  );
  assert.ok(
    provider.calls.filter((call) => ['completed', 'succeeded', 'ok'].includes(call.status))
      .length >= 2
  );
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.failure = error.stack;
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  report.calls = provider?.calls ?? [];
  await browser?.close();
  await host?.close();
  await provider?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      passed: report.passed,
      cleaned: report.cleaned,
      checks: report.checks,
      failure: report.failure
    })
  );
}
