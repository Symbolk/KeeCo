// Real personal-local installation and connection persistence in disposable SQLite.
/* global document, innerWidth */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-plugin-management-'));
const evidence = resolve(process.argv[2] ?? '.local/plugin-management');
const report = { passed: false, cleaned: false, isolated: true, checks: [], pageErrors: [] };
let host, browser, page, vite;
await mkdir(evidence, { recursive: true });
try {
  vite = await createViteServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite'),
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }
  });
  await vite.listen();
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32),
    cookieName = `plugin_management_${randomBytes(6).toString('hex')}`;
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: vite.resolvedUrls.local[0].replace(/\/$/, '') } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-plugin-management',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-plugin-management', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.accounts.localDefault({
    ip: null,
    userAgent: 'isolated-plugin-management'
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const imported = await api('/api/v1/standard-plugins/imports', {
    idempotencyKey: 'isolated-import',
    files: [
      {
        path: 'plugin.json',
        contentBase64: Buffer.from(
          JSON.stringify({
            $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
            name: 'calendar-check',
            version: '1.0.0',
            description: '日历记录查询'
          })
        ).toString('base64')
      },
      {
        path: 'mcp.json',
        contentBase64: Buffer.from(
          JSON.stringify({
            $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
            mcpServers: {
              calendar: { type: 'streamable-http', url: 'https://calendar.example/mcp' }
            }
          })
        ).toString('base64')
      },
      {
        path: 'README.md',
        contentBase64: Buffer.from('# 日历记录\n\n读取已授权的日历记录。').toString('base64')
      }
    ]
  });
  page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/market/plugins?keyword=calendar-check', {
    waitUntil: 'domcontentloaded'
  });
  await page.getByRole('button', { name: /calendar-check/ }).click();
  await page.getByRole('button', { name: '安装', exact: true }).click();
  await page.getByText('插件已安装，尚未激活。').waitFor();
  await page.getByRole('button', { name: '管理', exact: true }).click();
  const connection = page.getByRole('region', { name: 'MCP 连接 calendar' });
  await connection.waitFor();
  await page.screenshot({ path: join(evidence, 'management-desktop.png') });
  await page.getByLabel('calendar 允许的 IP 地址').fill('203.0.113.1');
  await page.getByLabel('calendar 允许的工具名').fill('read');
  await page.getByRole('combobox', { name: 'calendar 凭据方式' }).click();
  await page.getByText('Bearer Token', { exact: true }).last().click();
  await page.getByLabel('calendar 连接凭据').fill('isolated-browser-secret');
  await page.getByRole('button', { name: '保存连接授权' }).click();
  await page.getByText('连接已授权', { exact: true }).waitFor();
  const approvals = (await api('/api/v1/mcp/approvals')).data;
  assert.equal(approvals[0].credentialMethod, 'bearer');
  assert.ok(!JSON.stringify(approvals).includes('isolated-browser-secret'));
  report.checks.push('real_install_and_bearer_authorization_persist_without_secret_readback');
  await page.reload();
  await page.getByRole('button', { name: '管理', exact: true }).click();
  await page.getByText('连接已授权', { exact: true }).waitFor();
  await page.getByRole('region', { name: '配置连接授权', exact: true }).waitFor();
  await page.getByLabel('calendar 允许的工具名').fill('read, search');
  await page.getByRole('button', { name: '插件详情', exact: true }).click();
  await page.getByRole('button', { name: '管理', exact: true }).click();
  assert.equal(await page.getByLabel('calendar 允许的工具名').inputValue(), 'read, search');
  await page.getByRole('button', { name: '保存连接授权' }).click();
  await page.waitForFunction(() =>
    document.querySelector('.plugin-connection-facts')?.textContent?.includes('search')
  );
  assert.equal((await api('/api/v1/mcp/approvals')).data[0].credentialMethod, 'bearer');
  report.checks.push(
    'reload_restores_authorization_views_keep_draft_and_save_preserves_credential'
  );
  await page.getByRole('button', { name: '插件详情', exact: true }).click();
  assert.equal(await page.locator('.plugin-detail-document [role=tablist]').count(), 0);
  await page.getByLabel('资源信息', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'plugin-detail-desktop.png') });
  await page.getByRole('button', { name: /^返回(目录|插件集市)$/ }).click();
  assert.ok(page.url().includes('keyword=calendar-check'));
  await page.getByRole('tab', { name: '已安装', exact: true }).click();
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('[role="tab"]')).some(
      (tab) => tab.textContent === '已安装' && tab.getAttribute('aria-selected') === 'true'
    )
  );
  await page.getByRole('button', { name: /calendar-check/ }).waitFor();
  await page.screenshot({ path: join(evidence, 'installed-desktop.png') });
  const row = page.getByRole('button', { name: /calendar-check/ });
  await row.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '管理', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText('连接已授权', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(evidence, 'management-mobile.png') });
  const detailUrl = page.url();
  await page.goto(origin + '/settings');
  await page.getByRole('link', { name: '常规', exact: true }).click();
  await page.getByRole('button', { name: '暗色', exact: true }).click();
  await page.goto(detailUrl);
  await page.getByRole('button', { name: '管理', exact: true }).click();
  await page.getByText('连接已授权', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(evidence, 'management-mobile-dark.png') });
  report.checks.push('filtered_return_installed_view_keyboard_entry_and_390px_layout');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(origin + '/profile/connections');
  await page.waitForURL('**/market/plugins');
  await page.getByRole('button', { name: 'GitHub 官方', exact: true }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: '插件生命周期 官方', exact: true }).count(),
    0
  );
  assert.equal(await page.getByRole('link', { name: '连接器', exact: true }).count(), 0);
  const coreEntries = (await api('/api/v1/plugin-market/catalog')).items.filter(
    (item) => item.product.packageKey === 'keeco-data'
  );
  assert.equal(coreEntries.length, 1);
  assert.equal(coreEntries[0].context.installation, 'installed');
  assert.equal(coreEntries[0].context.health, 'available');
  assert.equal(coreEntries[0].product.sourceNamespace, 'keeco-data');
  const lingjiHeading = page.getByRole('heading', { name: '灵玑专区', exact: true });
  await lingjiHeading.waitFor();
  assert.equal(await page.locator('.plugin-catalog-groups h2').first().textContent(), '灵玑专区');
  await page.getByRole('option', { name: '灵玑专区', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.catalog-item').length === 1);
  assert.equal(await page.locator('.catalog-item').count(), 1);
  await page.getByRole('button', { name: 'DataMind 官方', exact: true }).click();
  await page
    .locator('.plugin-detail-identity [data-product-status="capability:available"]')
    .waitFor();
  assert.equal(await page.getByRole('button', { name: '安装', exact: true }).count(), 0);
  await page.getByRole('button', { name: '停用', exact: true }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: '停用', exact: true }).click();
  await page.getByRole('button', { name: '确认', exact: true }).click();
  await page.getByRole('button', { name: '启用', exact: true }).waitFor();
  await page
    .locator('.plugin-detail-identity [data-product-status="capability:unavailable"]')
    .waitFor();
  await page.locator('.plugin-detail-identity').getByText('已停用', { exact: true }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: '启用', exact: true }).click();
  await page.getByRole('button', { name: '停用', exact: true }).waitFor();
  await page
    .locator('.plugin-detail-identity [data-product-status="capability:available"]')
    .waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(evidence, 'datamind-detail-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: /^返回(目录|插件集市)$/ }).click();
  assert.equal(new URL(page.url()).searchParams.get('source'), 'lingji');
  await page.waitForFunction(() => document.querySelectorAll('.catalog-item').length === 1);
  assert.equal(await page.locator('.catalog-item').count(), 1);
  await page.getByRole('option', { name: '全部', exact: true }).click();
  report.checks.push(
    'lingji_core_available_without_install_disable_enable_reload_and_filtered_return'
  );
  await page.screenshot({ path: join(evidence, 'plugin-catalog-dark.png') });
  await page.getByRole('button', { name: '插件目录显示选项', exact: true }).click();
  await page.getByRole('menuitem', { name: '名称排序', exact: true }).click();
  await page.getByRole('heading', { name: '应用服务', exact: true }).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'GitHub 官方', exact: true }).click();
  await page.getByRole('region', { name: '能力与权限', exact: true }).waitFor();
  await page.getByText('支持的授权方式', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'github-detail-dark.png') });
  const githubDetailUrl = page.url();
  await page.goto(origin + '/settings');
  await page.getByRole('button', { name: '明亮', exact: true }).click();
  await page.goto(githubDetailUrl);
  await page.getByText('支持的授权方式', { exact: true }).waitFor();
  const metadata = page.getByLabel('资源信息');
  assert.equal(
    await metadata
      .locator('dt')
      .allTextContents()
      .then((labels) => labels.join(',')),
    '分类,开发者'
  );
  await page.screenshot({ path: join(evidence, 'github-detail-light.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(evidence, 'github-detail-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: /^返回(目录|插件集市)$/ }).click();
  await page.screenshot({ path: join(evidence, 'plugin-catalog-light.png') });
  await page.getByRole('button', { name: 'HTTP 请求 官方', exact: true }).click();
  await page.getByRole('button', { name: '管理', exact: true }).click();
  await page.getByRole('button', { name: '连接账号', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '连接账号', exact: true });
  assert.equal(await dialog.getByRole('combobox').count(), 0);
  await dialog.getByLabel('账号名称', { exact: true }).fill('Isolated service account');
  await dialog.getByLabel('服务地址', { exact: true }).fill('https://api.example.com');
  await dialog.getByLabel('访问令牌', { exact: true }).fill('isolated-service-token');
  await dialog.getByRole('button', { name: '保存连接', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText('Isolated service account', { exact: true }).waitFor();
  const services = (await api('/api/v1/connections')).connections;
  const account = services.find((item) => item.accountLabel === 'Isolated service account');
  assert.equal(account.authorizationMethod, 'bearer');
  assert.ok(!JSON.stringify(services).includes('isolated-service-token'));
  await page.reload();
  await page.getByRole('button', { name: '管理', exact: true }).click();
  await page.getByText('Isolated service account', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'service-account-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(evidence, 'service-account-mobile.png') });
  await page.getByRole('button', { name: '断开连接', exact: true }).click();
  await page.getByRole('button', { name: '确认', exact: true }).click();
  await page.getByText('已断开', { exact: true }).waitFor();
  assert.equal(
    (await api('/api/v1/connections')).connections.find(
      (item) => item.connectionId === account.connectionId
    ).status,
    'revoked'
  );
  await page.goto(origin + '/market/plugins');
  await page.getByRole('button', { name: '白板 官方', exact: true }).click();
  const examples = page.getByRole('region', { name: '使用示例', exact: true });
  await examples.waitFor();
  await page.setViewportSize({ width: 320, height: 740 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(evidence, 'whiteboard-detail-mobile.png') });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: join(evidence, 'whiteboard-detail-desktop.png') });
  const scenario = examples.getByRole('button').last();
  const prompt = (await scenario.getAttribute('aria-label')).replace('在会话中使用：', '');
  await scenario.click();
  await page.waitForURL('**/session');
  const composer = page.getByRole('textbox', { name: '消息输入', exact: true });
  await composer.waitFor();
  assert.ok((await composer.inputValue()).includes(prompt));
  await page.reload();
  await composer.waitFor();
  assert.equal((await composer.inputValue()).split(prompt).length - 1, 1);
  report.checks.push('scenario_prefills_shared_composer_without_sending_or_duplicate_on_reload');
  await page.getByRole('button', { name: /^插件，当前/ }).click();
  await page.getByRole('textbox', { name: '搜索插件', exact: true }).fill('DataMind');
  await page.getByText('会话内置', { exact: true }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: '加入组合 DataMind', exact: true }).count(),
    0
  );
  await page.screenshot({ path: join(evidence, 'datamind-conversation-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(evidence, 'datamind-conversation-mobile.png') });
  report.checks.push('conversation_default_visible_without_manual_selection_desktop_and_mobile');

  await page.goto(origin + '/profile/devices');
  await page.getByRole('region', { name: '设备连接', exact: true }).waitFor();
  assert.equal(await page.getByText('Isolated service account', { exact: true }).count(), 0);
  report.checks.push(
    'legacy_entry_redirect_runtime_filter_fixed_provider_connection_persistence_disconnect_device_separation'
  );
  assert.equal(imported.revision.packageKey, 'calendar-check');
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  if (page) await page.screenshot({ path: join(evidence, 'failed.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await vite?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
