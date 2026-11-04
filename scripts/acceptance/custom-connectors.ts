import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { loopbackPeer } from '../../tests/fixtures/mcp-installed/helpers.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-custom-connectors-')));
const evidence = resolve(process.argv[2] || '.local/custom-connectors-flow');
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  mcpHandshakes: 0,
  checks: [] as string[],
  errors: [] as string[]
};
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let peer: Awaited<ReturnType<typeof loopbackPeer>> | undefined;
try {
  await mkdir(evidence, { recursive: true });
  const allocator = createServer();
  await new Promise<void>((done) => allocator.listen(0, '127.0.0.1', done));
  const port = (allocator.address() as { port: number }).port;
  await new Promise<void>((done) => allocator.close(() => done()));
  const origin = `http://127.0.0.1:${port}`;
  const cookieName = `custom_connector_${randomBytes(6).toString('hex')}`;
  const key = randomBytes(32);
  const config = configSchema.parse({
    server: { port },
    identity: { mode: 'local-default', localOrigin: origin, cookieName },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' },
    dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
  });
  host = await startPersonalLocal(config, {
    admissionRuns: true,
    hostKey: {
      id: 'isolated-custom-connectors',
      state: async () => 'available',
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  });
  const bootstrap = await host.owners.bootstrap({
    ip: '127.0.0.1',
    userAgent: 'custom-connectors-acceptance'
  });
  peer = await loopbackPeer();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    extraHTTPHeaders: { origin }
  });
  await context.addCookies([{ name: cookieName, value: bootstrap.token, url: origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.errors.push(String(error)));
  await page.goto(`${origin}/profile/connections`);
  await page.getByRole('button', { name: '新建', exact: true }).waitFor();
  await page.getByText('GitHub', { exact: true }).waitFor();
  assert.equal(await page.getByText('HTTP 服务', { exact: true }).count(), 0);
  await page.screenshot({
    path: join(evidence, 'desktop.png'),
    fullPage: true,
    animations: 'disabled'
  });
  await page.getByRole('button', { name: '新建', exact: true }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '新建自定义连接器' });
  await dialog.getByLabel('服务地址', { exact: true }).waitFor();
  await dialog.getByLabel('访问令牌', { exact: true }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 1);
  assert.equal(await dialog.getByRole('button', { name: '继续', exact: true }).count(), 0);
  const dialogIdentity = await dialog.getAttribute('aria-labelledby');
  await dialog.getByLabel('服务地址', { exact: true }).fill('https://example.com');
  await dialog.getByLabel('访问令牌', { exact: true }).fill('isolated-draft-token');
  await dialog.getByRole('button', { name: '连接', exact: true }).click({ trial: true });
  await page.screenshot({
    path: join(evidence, 'desktop-http.png'),
    fullPage: true,
    animations: 'disabled'
  });
  await dialog.getByRole('combobox', { name: '协议', exact: true }).click();
  await page.getByTitle('MCP', { exact: true }).click();
  await dialog.getByLabel('名称', { exact: true }).fill('协议切换草稿');
  await dialog.getByRole('combobox', { name: '协议', exact: true }).click();
  await page.getByTitle('HTTP', { exact: true }).click();
  await dialog.getByLabel('访问令牌', { exact: true }).waitFor();
  assert.equal(
    await dialog.getByLabel('访问令牌', { exact: true }).inputValue(),
    'isolated-draft-token'
  );
  assert.equal(await dialog.getAttribute('aria-labelledby'), dialogIdentity);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.ant-select-dropdown').waitFor({ state: 'hidden' });
  await dialog.getByRole('button', { name: '连接', exact: true }).click({ trial: true });
  await page.screenshot({
    path: join(evidence, 'mobile-http.png'),
    fullPage: true,
    animations: 'disabled'
  });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(
    await page
      .getByRole('button', { name: '新建', exact: true })
      .evaluate((el) => el === document.activeElement),
    true
  );
  report.checks.push(
    'one dialog opens HTTP fields directly; protocol switch preserves draft and modal; cancel restores focus'
  );
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await dialog.getByLabel('访问令牌', { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel('访问令牌', { exact: true }).inputValue(), '');
  await dialog.getByLabel('服务地址', { exact: true }).fill('https://example.com');
  await dialog.getByLabel('访问令牌', { exact: true }).fill('isolated-http-token');
  let httpWrites = 0;
  await page.route('**/api/v1/connections/attempts/*/continue', async (route) => {
    if (++httpWrites === 1)
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'isolated_failure', message: '隔离验收：请重试' } })
      });
    else await route.continue();
  });
  await dialog.getByLabel('访问令牌', { exact: true }).press('Enter');
  await dialog.getByRole('alert').waitFor();
  assert.equal(
    await dialog.getByLabel('访问令牌', { exact: true }).inputValue(),
    'isolated-http-token'
  );
  await dialog.getByLabel('访问令牌', { exact: true }).press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  await page
    .locator('.profile-connections-row')
    .filter({ hasText: 'https://example.com' })
    .waitFor();
  assert.equal(httpWrites, 2);
  await page.unroute('**/api/v1/connections/attempts/*/continue');
  report.checks.push(
    'HTTP Enter submit preserves inputs on failure, retries real encrypted connection write, then closes the single dialog'
  );
  await page.getByRole('button', { name: '新建', exact: true }).click();
  await dialog.getByLabel('访问令牌', { exact: true }).waitFor();
  await dialog.getByRole('combobox', { name: '协议', exact: true }).click();
  await page.getByTitle('MCP', { exact: true }).click();
  await page.locator('.ant-select-dropdown').waitFor({ state: 'hidden' });
  await dialog.getByLabel('名称', { exact: true }).fill('本机 MCP 验收');
  await dialog.getByLabel('服务地址', { exact: true }).fill(peer.url);
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole('button', { name: '保存并配置授权' }).click({ trial: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({
    path: join(evidence, 'mobile-new.png'),
    fullPage: true,
    animations: 'disabled'
  });
  let writes = 0;
  await page.route('**/api/v1/standard-plugins/custom-connectors', async (route) => {
    if (route.request().method() === 'POST' && ++writes === 1)
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'isolated_failure' } })
      });
    else await route.continue();
  });
  await dialog.getByRole('button', { name: '保存并配置授权' }).click();
  await dialog.getByText('连接器保存失败，请重试。').waitFor();
  assert.equal(await dialog.getByLabel('名称', { exact: true }).inputValue(), '本机 MCP 验收');
  await dialog.getByRole('button', { name: '保存并配置授权' }).click();
  const management = page.getByRole('dialog', { name: '本机 MCP 验收', exact: true });
  await management.waitFor();
  assert.equal(await page.getByRole('dialog').count(), 1);
  assert.equal(await management.getAttribute('aria-labelledby'), dialogIdentity);
  await management.getByRole('button', { name: '解析地址', exact: true }).click();
  await management.getByLabel('service 允许的 IP 地址', { exact: true }).fill('127.0.0.1');
  await management.getByLabel('允许访问私有网络', { exact: true }).check();
  await management.getByLabel('service 允许的工具名', { exact: true }).fill('echo');
  assert.equal(
    await management.getByRole('button', { name: '连接', exact: true }).isDisabled(),
    true
  );
  await management.getByRole('button', { name: '保存连接授权', exact: true }).click();
  await management.getByText('连接已授权', { exact: true }).waitFor();
  await management.getByRole('button', { name: '连接', exact: true }).click();
  await management.getByRole('button', { name: '断开', exact: true }).waitFor();
  await management.getByRole('button', { name: '断开', exact: true }).click({ trial: true });
  assert.ok(peer.lists > 0);
  report.mcpHandshakes = peer.lists;
  await page.screenshot({
    path: join(evidence, 'mobile-authorized.png'),
    fullPage: true,
    animations: 'disabled'
  });
  await page.keyboard.press('Escape');
  await management.waitFor({ state: 'hidden' });
  await page.reload();
  await page.getByRole('button', { name: '管理连接', exact: true }).waitFor();
  await page.getByText('MCP · 已连接', { exact: true }).waitFor();
  assert.equal(await page.getByText('暂无连接', { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({
    path: join(evidence, 'mobile-connected.png'),
    fullPage: true,
    animations: 'disabled'
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({
    path: join(evidence, 'desktop-connected.png'),
    fullPage: true,
    animations: 'disabled'
  });
  await page.getByRole('button', { name: '管理连接', exact: true }).click();
  await management.getByRole('button', { name: '撤销连接授权', exact: true }).click();
  await page.getByRole('button', { name: '撤销授权', exact: true }).click();
  await management.getByText('连接尚未授权或已撤销', { exact: true }).waitFor();
  await page.getByText('MCP · 连接不可用', { exact: true }).waitFor();
  await management.getByRole('button', { name: '断开', exact: true }).click();
  await management.getByRole('button', { name: '连接', exact: true }).waitFor();
  report.checks.push(
    'failed save retains draft and retry persists once; private loopback access and tool allow-list explicitly approved; official SDK MCP handshake; reload, revoke invalidates readiness, disconnect; desktop/390px'
  );
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.errors.push(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await peer?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
