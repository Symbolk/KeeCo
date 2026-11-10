/* global document, innerWidth */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-peer-ui-'));
const evidence = resolve(process.argv[2] ?? '.local/peer-lan-acceptance');
const upstream = process.argv[3] ?? 'http://127.0.0.1:5173';
assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(upstream));
const hosts = [];
let browser;
const report = {
  isolated: true,
  transport: 'real TLS 1.3 over loopback',
  physicalLan: false,
  networkAdapter: 'isolated loopback host facts; no multicast publication',
  checks: [],
  pageErrors: [],
  externalRequests: [],
  cleaned: false,
  passed: false
};
await mkdir(evidence, { recursive: true });
async function boot(label) {
  const allocator = createServer();
  await new Promise((done) => allocator.listen(0, '127.0.0.1', done));
  const port = allocator.address().port;
  await new Promise((done) => allocator.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  const runtime = await startPersonalLocal(
    configSchema.parse({
      server: { host: '127.0.0.1', port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `isolated_peer_${label}`
      },
      personal: { dataRoot: join(root, label, 'data') },
      artifacts: { directory: join(root, label, 'attachments') },
      dev: { ui: { upstream } },
      logging: { level: 'silent' }
    }),
    {
      hostKey: {
        id: `isolated-${label}`,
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
            discoveryAvailable: true
          }
        ]
      },
      peerAdvertisement: { start: async () => ({ close: async () => {} }) }
    }
  );
  const host = { runtime, origin, label };
  hosts.push(host);
  return host;
}
async function post(page, host, action, data = {}) {
  const response = await page.request.post(
    `${host.origin}/api/v1/connectors/devices/lan/${action}`,
    { headers: { origin: host.origin }, data }
  );
  assert.equal(response.status(), 200, await response.text());
  return response.json();
}
async function open(host) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) &&
      !['data:', 'blob:'].includes(url.protocol)
    ) {
      report.externalRequests.push(url.origin);
      return route.abort();
    }
    return route.continue();
  });
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  const response = await page.request.post(`${host.origin}/api/v1/auth/local-default`, {
    headers: {
      origin: host.origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.runtime.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(response.status(), 200, await response.text());
  const me = await page.request.get(`${host.origin}/api/v1/me`);
  host.accountId = (await me.json()).accountId;
  await page.goto(`${host.origin}/profile/connections`, { waitUntil: 'domcontentloaded' });
  const entry = page.getByRole('button', { name: '先看看工作台', exact: true });
  if (await entry.isVisible({ timeout: 3000 }).catch(() => false)) await entry.click();
  await page.goto(`${host.origin}/profile/connections`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('region', { name: '局域网设备' }).waitFor({ timeout: 60000 });
  return page;
}
async function configure(page, label) {
  await page
    .getByRole('region', { name: '局域网设备' })
    .getByRole('button', { name: '设置', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('设备名称', { exact: true }).fill(label);
  await dialog.getByRole('combobox', { name: '网卡', exact: true }).click();
  await page.getByText('isolated-loopback · 127.0.0.1', { exact: true }).last().click();
  await dialog.getByRole('button', { name: '保存并开启' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page
    .getByRole('region', { name: '局域网设备' })
    .getByText('已开启', { exact: true })
    .waitFor();
}
try {
  const a = await boot('a');
  const b = await boot('b');
  browser = await chromium.launch({ headless: true });
  const pa = await open(a),
    pb = await open(b);
  assert.notEqual(a.accountId, b.accountId);
  await configure(pa, '设备 A');
  await configure(pb, '设备 B');
  const regionA = pa.getByRole('region', { name: '局域网设备' }),
    regionB = pb.getByRole('region', { name: '局域网设备' });
  await regionA.getByRole('button', { name: '配对码', exact: true }).click();
  const inviteDialog = pa.getByRole('dialog');
  const code = await inviteDialog
    .getByRole('textbox', { name: '配对码', exact: true })
    .inputValue();
  assert.ok(code.length > 100);
  await inviteDialog.getByRole('button', { name: /close|关闭/i }).click();
  await regionB.getByRole('button', { name: '连接设备', exact: true }).click();
  await pb.getByRole('dialog').getByRole('textbox', { name: '配对码', exact: true }).fill(code);
  await pb.getByRole('dialog').getByRole('button', { name: '核对设备' }).click();
  await pb.getByRole('dialog').getByText('设备 A', { exact: true }).waitFor();
  assert.equal((await post(pb, b, 'status')).pairs.length, 0);
  await pb.getByRole('dialog').getByRole('button', { name: '确认连接' }).click();
  await pb.getByRole('dialog').waitFor({ state: 'hidden' });
  await regionA.getByRole('button', { name: '确认配对' }).click();
  await regionB.getByRole('button', { name: '刷新', exact: true }).click();
  await regionB.getByText('已配对', { exact: true }).waitFor();
  await regionB.getByRole('button', { name: '检查连接' }).click();
  await regionB.getByText('对方未授权或授权已到期', { exact: true }).waitFor();
  await regionA.getByRole('button', { name: '授权', exact: true }).click();
  await pa.getByRole('dialog').getByText('允许对方读取本机设备状态', { exact: true }).waitFor();
  await pa.getByRole('dialog').getByRole('button', { name: '确认授权' }).click();
  await pa.getByRole('dialog').waitFor({ state: 'hidden' });
  await regionA.getByRole('button', { name: '撤销授权' }).waitFor();
  await regionB.getByRole('button', { name: '检查连接' }).click();
  await regionB.getByText('设备 A · TLSv1.3 · 已连接', { exact: true }).waitFor();
  report.checks.push(
    'UI-save-selected-interface',
    'QR/manual-invitation',
    'preview-without-pairing',
    'both-confirmations',
    'denied-before-grant',
    'directional-expiring-grant',
    'TLS-resource-read'
  );
  for (const [name, width, height] of [
    ['desktop', 1440, 1000],
    ['narrow', 390, 844]
  ]) {
    await pa.setViewportSize({ width, height });
    assert.equal(await pa.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await pa.screenshot({ path: join(evidence, `${name}.png`), fullPage: true });
  }
  await pa.setViewportSize({ width: 1440, height: 1000 });
  await pa.reload({ waitUntil: 'domcontentloaded' });
  await regionA.getByRole('button', { name: '撤销授权' }).waitFor();
  await regionA.getByRole('button', { name: '撤销授权' }).click();
  await regionA.getByText('已撤销', { exact: true }).waitFor();
  await regionB.getByRole('button', { name: '检查连接' }).click();
  await regionB.getByText('对方未授权或授权已到期', { exact: true }).waitFor();
  await regionA.getByRole('button', { name: '撤销配对' }).click();
  await pa.getByRole('dialog').getByRole('button', { name: '确认撤销' }).click();
  await pa.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal((await post(pb, b, 'status')).pairs[0].state, 'revoked');
  for (const [page, host] of [
    [pa, a],
    [pb, b]
  ]) {
    const me = await page.request.get(`${host.origin}/api/v1/me`);
    assert.equal((await me.json()).accountId, host.accountId);
    const otherOrigin = await page.request.post(
      `${host.origin}/api/v1/connectors/devices/lan/invite`,
      { headers: { origin: 'https://invalid.test' }, data: {} }
    );
    assert.equal(otherOrigin.status(), 403);
    const anonymous = await fetch(`${host.origin}/api/v1/connectors/devices/lan/status`, {
      method: 'POST',
      headers: { origin: host.origin, 'content-type': 'application/json' },
      body: '{}'
    });
    assert.equal(anonymous.status, 401);
  }
  assert.deepEqual(report.pageErrors, []);
  report.checks.push(
    'responsive-layout',
    'reload-persisted-grant',
    'revoked-access-denied',
    'revocation-delivered',
    'independent-account-IDs',
    'local-cookie-required',
    'cross-origin-denied'
  );
  report.passed = true;
} catch (error) {
  report.failure = error.message;
  report.surfaces = await Promise.all(
    (browser?.contexts() ?? [])
      .flatMap((c) => c.pages())
      .map(async (p) => ({
        url: p.url(),
        body: (
          await p
            .locator('body')
            .innerText()
            .catch(() => '')
        ).slice(0, 4000)
      }))
  );
  throw error;
} finally {
  await browser?.close();
  for (const host of hosts.reverse()) await host.runtime.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
