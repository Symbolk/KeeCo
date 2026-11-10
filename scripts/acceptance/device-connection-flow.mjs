/* global document, innerWidth, localStorage */
// Production UI and real peer TLS/SQLite; no model calls or daily data access.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
const evidence = resolve(process.argv[2] ?? '.local/device-connection-flow');
const root = await mkdtemp(join(tmpdir(), 'keeco-device-flow-'));
const report = {
  passed: false,
  cleaned: false,
  realPairing: true,
  modelCalls: false,
  checks: [],
  errors: []
};
const hosts = [];
let browser;
await mkdir(evidence, { recursive: true });
async function device(label) {
  const port = await allocateLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32),
    cookieName = `device_flow_${randomBytes(6).toString('hex')}`;
  const host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName },
      personal: { dataRoot: join(root, label, 'data') },
      artifacts: { directory: join(root, label, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      hostKey: {
        id: label,
        state: async () => 'available',
        current: async () => ({ keyId: label, key }),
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
  hosts.push(host);
  const login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-device-flow' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  context.setDefaultTimeout(20000);
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  const page = await context.newPage();
  page.on('pageerror', (error) => report.errors.push(error.message));
  const command = async (action, body = {}) => {
    const response = await context.request.post(
      origin + '/api/v1/connectors/devices/lan/' + action,
      { headers: { origin }, data: body }
    );
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  await page.goto(origin + '/profile/devices');
  await page.getByRole('button', { name: '连接设备', exact: true }).waitFor();
  return { page, context, command };
}
async function invite(device, label) {
  const { page } = device;
  await page.getByRole('button', { name: '连接设备', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '连接设备', exact: true });
  await dialog.getByLabel('这台设备的名称', { exact: true }).fill(label);
  const response = page.waitForResponse((r) => r.url().endsWith('/lan/invite') && r.ok());
  await dialog.getByRole('button', { name: '生成连接码', exact: true }).click();
  const code = (await (await response).json()).code;
  await dialog.getByText('等待另一台设备连接…', { exact: true }).waitFor();
  return { dialog, code };
}
async function joinDevice(device, code) {
  const { page } = device;
  await page.getByRole('button', { name: '连接设备', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '连接设备', exact: true });
  await dialog.getByRole('tab', { name: '输入连接码', exact: true }).click();
  await dialog.getByLabel('连接码', { exact: true }).fill(code);
  await dialog.getByRole('button', { name: '继续', exact: true }).click();
  await dialog.getByRole('button', { name: '连接这台设备', exact: true }).click();
  await dialog.getByText('请在另一台设备上核对并允许连接', { exact: true }).waitFor();
  assert.equal(await dialog.getByText('配对完成', { exact: true }).count(), 0);
  return dialog;
}
try {
  browser = await chromium.launch();
  const a = await device('computer'),
    b = await device('phone');
  assert.equal(await a.page.locator('.local-peer button:visible').count(), 1);
  await a.page.screenshot({ path: join(evidence, 'devices-empty.png') });
  const first = await invite(a, '家里的电脑');
  for (const width of [1440, 390, 320]) {
    await a.page.setViewportSize({ width, height: 900 });
    assert.ok(await a.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await a.page.screenshot({ path: join(evidence, `invitation-${width}.png`) });
  }
  const outgoing = await joinDevice(b, first.code);
  await first.dialog.getByRole('button', { name: '一致，允许连接', exact: true }).waitFor();
  assert.equal(
    await first.dialog.locator('.local-peer-code').innerText(),
    await outgoing.locator('.local-peer-code').innerText()
  );
  await a.page.screenshot({ path: join(evidence, 'verify-320.png') });
  // A failed approval must retain the request and must not advance the UI or grant access.
  await a.page.route('**/lan/decide', (route) => route.abort('failed'), { times: 1 });
  await first.dialog.getByRole('button', { name: '一致，允许连接', exact: true }).click();
  await first.dialog.locator('.ant-alert').waitFor();
  assert.equal((await a.command('status')).pairs[0].state, 'pending');
  await first.dialog.getByRole('button', { name: '一致，允许连接', exact: true }).click();
  await outgoing.getByText('配对完成', { exact: true }).waitFor();
  await first.dialog.getByText('配对完成', { exact: true }).waitFor();
  const aStatus = await a.command('status'),
    bStatus = await b.command('status');
  assert.equal(aStatus.pairs[0].acknowledged, true);
  assert.equal(bStatus.pairs[0].acknowledged, true);
  assert.deepEqual(aStatus.pairs[0].grants, []);
  assert.deepEqual(bStatus.pairs[0].grants, []);
  await first.dialog.getByRole('button', { name: '完成', exact: true }).click();
  await outgoing.getByRole('button', { name: '完成', exact: true }).click();
  await first.dialog.waitFor({ state: 'hidden' });
  assert.equal(
    await a.page
      .getByRole('button', { name: '连接设备', exact: true })
      .evaluate((el) => el === document.activeElement),
    true
  );
  report.checks.push(
    'single entry; real two-host pairing; equal verification codes; failed approval retry; acknowledgement before completion; zero implicit resource grants; close restores focus'
  );
  const row = a.page.locator('.local-peer-device summary').first();
  // Completed devices have no exposed management buttons until opened, and work by keyboard.
  if ((await a.page.locator('.local-peer-device details').first().getAttribute('open')) !== null)
    await row.click();
  assert.equal(await a.page.locator('.local-peer-device button:visible').count(), 0);
  await row.focus();
  await a.page.keyboard.press('Enter');
  await a.page.getByRole('button', { name: '允许访问', exact: true }).click();
  await a.page.getByRole('menuitem', { name: '查看设备状态', exact: true }).click();
  const grant = a.page.getByRole('dialog', { name: '允许访问', exact: true });
  await grant.getByRole('button', { name: '确认授权', exact: true }).click();
  await grant.waitFor({ state: 'hidden' });
  const grants = (await a.command('status')).pairs[0].grants;
  assert.equal(grants.length, 1);
  assert.equal(grants[0].action, 'device.status.read');
  await a.page.reload();
  await a.page.locator('.local-peer-device summary').first().waitFor();
  for (const width of [1440, 390, 320]) {
    await a.page.setViewportSize({ width, height: 900 });
    assert.ok(await a.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await a.page.screenshot({ path: join(evidence, `devices-${width}.png`) });
  }
  await a.page.evaluate(() => localStorage.setItem('tlaic.app.themeMode', 'dark'));
  await a.page.reload();
  await a.page.locator('.local-peer-device summary').first().waitFor();
  await a.page.screenshot({ path: join(evidence, 'devices-dark-320.png') });
  await a.page.getByRole('button', { name: '连接设备', exact: true }).click();
  await a.page.setViewportSize({ width: 320, height: 640 });
  const darkDialog = a.page.getByRole('dialog', { name: '连接设备', exact: true });
  await darkDialog.getByRole('button', { name: '生成连接码', exact: true }).click();
  await darkDialog.getByRole('button', { name: '复制连接码', exact: true }).waitFor();
  assert.ok(await a.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await darkDialog
    .getByRole('button', { name: '作废连接码', exact: true })
    .scrollIntoViewIfNeeded();
  await a.page.screenshot({ path: join(evidence, 'invitation-dark-320.png') });
  await darkDialog.getByRole('button', { name: '作废连接码', exact: true }).click();
  await darkDialog.getByRole('button', { name: '生成连接码', exact: true }).waitFor();
  await a.page.keyboard.press('Escape');
  await darkDialog.waitFor({ state: 'hidden' });
  report.checks.push(
    'dark 320px layout; compact-height modal scroll; invitation revoked without disconnecting existing devices'
  );
  await a.page.locator('.local-peer-device summary').first().click();
  await a.page.getByRole('button', { name: '更多操作', exact: true }).click();
  await a.page.getByRole('menuitem', { name: '断开设备', exact: true }).click();
  await a.page
    .getByRole('dialog', { name: '断开设备', exact: true })
    .getByRole('button', { name: '确认撤销', exact: true })
    .click();
  await a.page.getByRole('dialog', { name: '断开设备', exact: true }).waitFor({ state: 'hidden' });
  assert.equal((await a.command('status')).pairs[0].state, 'revoked');
  report.checks.push(
    'keyboard row and menu; explicit status-only grant persists; desktop/390/320 layouts; confirmed disconnect'
  );
  const second = await invite(a, '家里的电脑');
  const secondOutgoing = await joinDevice(b, second.code);
  await second.dialog.getByRole('button', { name: '拒绝', exact: true }).click();
  await secondOutgoing.getByText('对方已拒绝连接', { exact: true }).waitFor();
  assert.equal(await secondOutgoing.getByText('配对完成', { exact: true }).count(), 0);
  report.checks.push('rejected pairing remains rejected and never appears completed');
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.failure = error.stack;
  for (const [i, context] of (browser?.contexts() ?? []).entries())
    await context
      .pages()[0]
      ?.screenshot({ path: join(evidence, `failure-${i}.png`) })
      .catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  for (const host of hosts.reverse()) await host.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
