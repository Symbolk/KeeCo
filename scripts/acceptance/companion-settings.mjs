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
const root = await mkdtemp(join(tmpdir(), 'keeco-companion-ui-'));
const evidence = resolve('.local/companion-phase2');
const report = {
  passed: false,
  cleaned: false,
  checks: [],
  limits: [
    'Isolated SQLite and current workspace UI; no real model request, desktop package or mobile-native validation; native notification show is a controlled host fixture.'
  ]
};
const nativeNotices = [];
let host, browser;
try {
  await mkdir(evidence, { recursive: true });
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`,
    key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName: 'isolated_companion_ui' },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated',
        companionNotificationsAvailable: async () => true,
        syncCompanionNotifications: async (batch) => {
          nativeNotices.push(batch);
          return {
            supported: true,
            shown: batch.notifications.filter((item) => item.announce).map((item) => item.id),
            failed: []
          };
        },
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-ui' });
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
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([
    { name: 'isolated_companion_ui', value: login.login.token, url: origin }
  ]);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(origin + '/settings/companion');
  const onboarding = page.getByRole('dialog', { name: '开始使用 KeeCo' });
  await onboarding.waitFor({ state: 'visible', timeout: 2500 }).catch(() => {});
  if (await onboarding.isVisible())
    await onboarding.getByRole('button', { name: '先看看工作台' }).click();
  await page.getByRole('heading', { name: '扣嗒', exact: true }).waitFor();
  const model = page.getByRole('combobox', { name: '扣嗒模型' });
  await model.click();
  await page.getByRole('option', { name: '隔离验收模型', exact: true }).click();
  await page.getByRole('combobox', { name: '委托工具' }).click();
  await page.getByRole('option', { name: /创建项目/ }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('switch', { name: '任务执行' }).click();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('已保存', { exact: true }).waitFor();
  await page.reload();
  await page.getByRole('switch', { name: '任务执行', checked: true }).waitFor();
  const saved = await (
    await context.request.get(origin + '/api/v1/personal-companion/settings')
  ).json();
  assert.equal(saved.record.settings.model.modelId, 'isolated-model');
  assert.deepEqual(saved.record.settings.delegatedTools, ['project.create']);
  report.checks.push('save/reload/actual API');
  await page.getByRole('switch', { name: '持续推进' }).click();
  await page.getByRole('switch', { name: '应用内通知' }).click();
  await page.getByRole('switch', { name: '系统通知' }).click();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('已保存', { exact: true }).waitFor();
  await page.reload();
  await page.getByRole('switch', { name: '持续推进', checked: true }).waitFor();
  const continuous = await (
    await context.request.get(origin + '/api/v1/personal-companion/settings')
  ).json();
  assert.equal(continuous.record.settings.continuous, true);
  assert.deepEqual(continuous.record.settings.notifications.channels, ['in-app', 'system']);
  Object.assign(saved, continuous);
  await page.getByRole('button', { name: '持续目标', exact: true }).click();
  await page.getByLabel('目标内容').fill('隔离验收草稿，不提交执行');
  await page.getByRole('button', { name: '刷新状态', exact: true }).click();
  assert.equal(await page.getByLabel('目标内容').inputValue(), '隔离验收草稿，不提交执行');
  report.checks.push('continuous save/reload; shared goal editor; refresh preserves draft');
  await page.getByLabel('目标内容').fill('隔离持续目标：检查执行失败后暂停');
  await page.getByRole('button', { name: '开启目标', exact: true }).click();
  await page.getByText('隔离持续目标：检查执行失败后暂停', { exact: true }).waitFor();
  await page.getByText('等待处理', { exact: true }).waitFor({ timeout: 45000 });
  report.checks.push('goal created through UI; unavailable model pauses background execution');
  await page.goto(origin + '/notifications');
  await page.getByText('扣嗒执行失败', { exact: true }).waitFor({ timeout: 30000 });
  assert(nativeNotices.some((batch) => batch.notifications.some((item) => item.announce)));
  const delivery = await host.runtime.context.sqliteDatabase.query(
    "SELECT notification_id FROM notification_system_delivery WHERE status='shown'"
  );
  assert.equal(delivery.rows.length, 1);
  report.checks.push(
    'system channel save/reload; private host adapter and durable show receipt (fixture)'
  );
  await page.getByRole('button', { name: '查看目标', exact: true }).click();
  await page.getByRole('tab', { name: '目标与续行', exact: true }).waitFor();
  await page
    .getByRole('region', { name: '目标续行', exact: true })
    .getByText('隔离持续目标：检查执行失败后暂停', { exact: true })
    .waitFor();
  const notices = await (await context.request.get(origin + '/api/self/v1/notifications')).json();
  assert.equal(notices.unreadCount, 0);
  assert.equal(notices.data.length, 1);
  report.checks.push('background in-app notification; read receipt; direct goal tab navigation');
  await page.goto(origin + '/settings/companion');
  await page.getByRole('button', { name: '持续目标', exact: true }).click();
  await page.getByLabel('目标内容').waitFor();
  await page.screenshot({ path: join(evidence, 'desktop.png'), fullPage: true });
  await page.getByRole('switch', { name: '任务执行' }).click();
  const competing = await context.request.post(origin + '/api/v1/personal-companion/settings', {
    headers: { origin },
    data: { expectedRevision: saved.record.revision, settings: saved.record.settings }
  });
  assert.equal(competing.status(), 200);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('设置已在其他位置修改，请重新读取后再保存。', { exact: true }).waitFor();
  assert.equal(
    await page.getByRole('switch', { name: '任务执行' }).getAttribute('aria-checked'),
    'false'
  );
  await page.getByRole('button', { name: '放弃修改并重新读取' }).click();
  await page.getByRole('switch', { name: '任务执行', checked: true }).waitFor();
  report.checks.push('conflict retains edits; explicit reload');
  await page.setViewportSize({ width: 390, height: 844 });
  const toggle = page.getByRole('switch', { name: '任务执行' });
  await toggle.focus();
  await page.keyboard.press('Space');
  const save = page.getByRole('button', { name: '保存', exact: true });
  await save.focus();
  await page.keyboard.press('Enter');
  await page.getByText('已保存', { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth
    ),
    true
  );
  await page.waitForFunction(
    () =>
      !globalThis.document
        .querySelector('.companion-settings-save')
        ?.classList.contains('ant-btn-loading')
  );
  await page.screenshot({ path: join(evidence, 'mobile-width.png'), fullPage: true });
  report.checks.push('390px layout/keyboard pause');
  await page.reload();
  await page.getByRole('button', { name: '持续目标', exact: true }).click();
  await page.getByLabel('目标内容').waitFor();
  assert.equal(
    await page.getByRole('button', { name: '开启目标', exact: true }).isDisabled(),
    true
  );
  await page.getByRole('button', { name: '停止目标', exact: true }).click();
  await page.getByText('已停止', { exact: true }).waitFor();
  report.checks.push('disabled companion keeps goal management accessible');
  const ensured = await context.request.post(origin + '/api/v1/personal-companion', {
    headers: { origin },
    data: {}
  });
  assert.equal(ensured.status(), 200);
  const companionId = (await ensured.json()).companion.sessionId;
  await host.runtime.context.sqliteDatabase.query('UPDATE sessions SET title=? WHERE id=?', [
    '交心',
    companionId
  ]);
  await page.getByRole('link', { name: '打开扣嗒' }).click();
  await page.waitForURL(origin + '/session/' + companionId);
  await page.getByRole('heading', { name: '扣嗒', exact: true }).waitFor();
  await page.getByRole('link', { name: '分身设置', exact: true }).click();
  await page.getByRole('heading', { name: '扣嗒', exact: true }).waitFor();
  const legacy = await context.request.get(origin + '/api/v1/personal-companion');
  assert.equal((await legacy.json()).companion.sessionId, companionId);
  report.checks.push('renamed entry preserves legacy session; direct settings return');
  report.passed = true;
} catch (error) {
  report.error = String(error);
  throw error;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
}
