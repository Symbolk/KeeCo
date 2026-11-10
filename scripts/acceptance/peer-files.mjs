/* global document, innerWidth */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { documentDigest } from '@keeco/document';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-peer-files-ui-'));
const evidence = resolve(process.argv[2] ?? '.local/peer-files-acceptance');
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
  const project = join(root, label, 'project');
  await mkdir(join(project, 'shared'), { recursive: true });
  await writeFile(join(project, 'shared', 'readme.txt'), 'LAN read-only material\n');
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
      admissionRuns: true,
      hostKey: {
        id: `isolated-${label}`,
        chooseProjectDirectory: async () => project,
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
  let failStatus = host.label === 'a';
  await page.route('**/api/v1/connectors/devices/lan/status', (route) =>
    failStatus
      ? route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'isolated_status_unavailable' })
        })
      : route.continue()
  );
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
  if (failStatus) {
    const region = page.getByRole('region', { name: '局域网设备' });
    await region.getByText('连接状态读取失败', { exact: true }).waitFor();
    failStatus = false;
    const retry = region.getByRole('button', { name: '重试', exact: true });
    await retry.focus();
    await retry.press('Enter');
    await region.getByRole('button', { name: '设置', exact: true }).waitFor();
    assert.equal(await region.getByText('连接状态读取失败', { exact: true }).count(), 0);
    report.checks.push('initial-status-failure-keyboard-recovery');
  }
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

  const request = async (page, host, path, data = {}) => {
    const r = await page.request.post(host.origin + path, {
      headers: { origin: host.origin },
      data
    });
    assert.equal(r.status(), 200, await r.text());
    return r.json();
  };
  const choice = await request(pa, a, '/api/v1/projects/local-folder/choose');
  await request(pa, a, '/api/v1/projects/local-folder/create', {
    name: '共享项目',
    commandKey: 'isolated-project',
    selectionToken: choice.selection.token
  });
  for (const region of [regionA, regionB]) {
    for (const name of ['文件', '传输记录', '保存到本机', '继续接收'])
      assert.equal(await region.getByRole('button', { name, exact: true }).count(), 0);
  }
  await regionA.getByRole('button', { name: '内容授权', exact: true }).click();
  await pa.getByRole('dialog').getByRole('combobox', { name: '项目', exact: true }).click();
  await pa.getByText('共享项目', { exact: true }).last().click();
  await pa.getByRole('dialog').getByRole('button', { name: 'shared/', exact: true }).click();
  await pa
    .getByRole('dialog')
    .getByText('允许对端智能体只读获取此范围内的材料。撤销后停止后续读取，已接收的副本不会删除。', {
      exact: true
    })
    .waitFor();
  await pa.screenshot({ path: join(evidence, 'content-authorization.png'), fullPage: true });
  await pa.getByRole('dialog').getByRole('button', { name: '确认授权', exact: true }).click();
  await pa.getByRole('dialog').waitFor({ state: 'hidden' });
  await regionA.getByText('共享项目 / shared · 只读', { exact: true }).waitFor();
  const grants = (await post(pa, a, 'status')).pairs.flatMap((p) => p.grants);
  assert.equal(grants.length, 1);
  assert.equal(grants[0].scope.pathPrefix, 'shared');
  await pa.reload();
  await pa
    .getByRole('region', { name: '局域网设备' })
    .getByText('共享项目 / shared · 只读', { exact: true })
    .waitFor();
  await pa.setViewportSize({ width: 390, height: 844 });
  assert.ok(await pa.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await pa.screenshot({ path: join(evidence, 'content-authorization-narrow.png'), fullPage: true });
  await pa
    .getByRole('region', { name: '局域网设备' })
    .getByRole('button', { name: '撤销授权', exact: true })
    .click();
  await pa
    .getByRole('region', { name: '局域网设备' })
    .getByText('已撤销', { exact: true })
    .waitFor();
  const capReply = await pa.request.get(`${a.origin}/api/v1/account/capability-authorizations`);
  assert.equal(capReply.status(), 200);
  const taskCapability = (await capReply.json()).capabilities.find(
    (c) => c.id === 'agent.capabilities'
  );
  const enabled = await pa.request.post(`${a.origin}/api/v1/account/capability-settings/batch`, {
    headers: { origin: a.origin },
    data: {
      enabled: true,
      items: [
        {
          capability: taskCapability.id,
          revision: taskCapability.settingsRevision,
          definitionDigest: taskCapability.definitionDigest
        }
      ]
    }
  });
  assert.equal(enabled.status(), 200);
  await regionA.getByRole('button', { name: '授权', exact: true }).click();
  await pa.getByRole('dialog').getByRole('combobox', { name: '授权范围' }).click();
  await pa.getByText('任务执行', { exact: true }).last().click();
  await pa.getByRole('dialog').getByRole('combobox', { name: '允许的工具' }).click();
  await pa.getByText(taskCapability.title, { exact: true }).last().click();
  await pa.getByRole('dialog').getByRole('combobox', { name: '允许的工具' }).press('Escape');
  const approvalSelect = pa.getByRole('dialog').getByRole('combobox', { name: '工具审批' });
  await approvalSelect.scrollIntoViewIfNeeded();
  await approvalSelect.click();
  await approvalSelect.press('ArrowDown');
  await approvalSelect.press('Enter');
  const responderSelect = pa.getByRole('dialog').getByRole('combobox', { name: '审批响应方' });
  await responderSelect.scrollIntoViewIfNeeded();
  await responderSelect.click();
  await responderSelect.press('ArrowDown');
  await responderSelect.press('Enter');
  await pa.getByRole('dialog').getByRole('spinbutton', { name: '每任务调用上限' }).fill('3');
  await pa.getByRole('dialog').getByRole('spinbutton', { name: '每任务时限（秒）' }).fill('90');
  await pa.getByRole('dialog').getByRole('spinbutton', { name: '预算预留（分）' }).fill('50');
  await pa.getByRole('dialog').getByRole('spinbutton', { name: '预算预留（分）' }).click();
  await pa.getByRole('option', { name: '设备状态读取', exact: true }).waitFor({ state: 'hidden' });
  await pa.screenshot({
    path: join(evidence, 'task-authorization-narrow.png'),
    fullPage: true,
    animations: 'disabled'
  });
  await pa.getByRole('dialog').getByRole('button', { name: '确认授权', exact: true }).click();
  await pa.getByRole('dialog').waitFor({ state: 'hidden' });
  await regionA.getByText('任务执行 · 3 次调用 · 90 秒', { exact: true }).waitFor();
  await pa.reload();
  const taskGrant = (await post(pa, a, 'status')).pairs
    .flatMap((p) => p.grants)
    .find((g) => g.action === 'task.execute');
  assert.deepEqual(taskGrant.execution, {
    maxCalls: 3,
    runDeadlineMs: 90000,
    budgetCents: 50,
    capabilities: [taskCapability.capability],
    approvalMode: 'always_ask',
    respond: true
  });
  assert.equal(
    await regionA.getByRole('button', { name: /提交任务|执行任务|传输文件|接收文件/ }).count(),
    0
  );
  await regionA.getByRole('button', { name: '撤销授权', exact: true }).click();
  assert.ok(
    (await post(pa, a, 'status')).pairs.flatMap((p) => p.grants).find((g) => g.id === taskGrant.id)
      .revoked
  );
  report.checks.push(
    'task-tools-and-approval-limits-persist',
    'task-grant-through-existing-authorization',
    'task-grant-persistence-and-revocation',
    'no-human-task-actions'
  );
  const db = a.runtime.runtime.context.sqliteDatabase;
  const owner = (
    await db.query(
      'SELECT a.owner_user_id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=?',
      [a.accountId]
    )
  ).rows[0];
  const documentId = newEntityId(),
    content = Buffer.from('isolated authorized document');
  await a.runtime.runtime.context.document.store.commitBatch(
    { tenantId: String(owner.tenant_id), userId: String(owner.owner_user_id) },
    documentId,
    {
      expectedVersion: 0,
      revision: {
        id: documentId,
        version: 1,
        content,
        digest: documentDigest(content),
        format: 'text',
        sourceName: '授权文档.txt'
      },
      proposals: [],
      receipt: {
        key: 'isolated-document',
        digest: documentDigest(content),
        response: { documentId }
      }
    }
  );
  await regionA.getByRole('button', { name: '授权', exact: true }).click();
  const syncScope = pa.getByRole('dialog').getByRole('combobox', { name: '授权范围' });
  await syncScope.click();
  await syncScope.press('ArrowDown');
  await syncScope.press('ArrowDown');
  await syncScope.press('Enter');
  const kindSelect = pa.getByRole('dialog').getByRole('combobox', { name: '内容类型' });
  await kindSelect.click();
  await kindSelect.press('ArrowDown');
  await kindSelect.press('ArrowDown');
  await kindSelect.press('ArrowDown');
  await kindSelect.press('Enter');
  const resources = pa.getByRole('dialog').getByRole('combobox', { name: '允许的内容' });
  await resources.click();
  await pa.getByText('授权文档.txt', { exact: true }).last().click();
  await resources.press('Escape');
  await pa
    .getByRole('dialog')
    .getByRole('checkbox', { name: '允许保存独立副本（撤销授权后仍保留）' })
    .check();
  await pa.screenshot({ path: join(evidence, 'sync-authorization-narrow.png'), fullPage: true });
  assert.ok(await pa.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await pa.getByRole('dialog').getByRole('button', { name: '确认授权', exact: true }).click();
  await pa.getByRole('dialog').waitFor({ state: 'hidden' });
  await pa.reload();
  const syncGrant = (await post(pa, a, 'status')).pairs
    .flatMap((p) => p.grants)
    .find((g) => g.action === 'resource.sync');
  assert.deepEqual(syncGrant.sync, {
    resourceKind: 'document',
    resourceIds: [documentId],
    includeContent: true,
    allowImport: true,
    retentionSeconds: 3600
  });
  await regionA.getByRole('button', { name: '授权', exact: true }).click();
  const rtcScope = pa.getByRole('dialog').getByRole('combobox', { name: '授权范围' });
  await rtcScope.click();
  for (let i = 0; i < 4; i++) await rtcScope.press('ArrowDown');
  await rtcScope.press('Enter');
  await pa.getByRole('dialog').getByRole('button', { name: '确认授权', exact: true }).click();
  await pa.getByRole('dialog').waitFor({ state: 'hidden' });
  await pa.reload();
  assert.ok((await post(pa, a, 'status')).pairs[0].webRtcExpiresAt);
  report.checks.push(
    'sync-exact-document-content-and-import-scope-persist',
    'webrtc-explicit-finite-consent-persists'
  );
  await regionA.getByRole('button', { name: '授权', exact: true }).click();
  const migrationScope = pa.getByRole('dialog').getByRole('combobox', { name: '授权范围' });
  await migrationScope.click();
  for (let i = 0; i < 5; i++) await migrationScope.press('ArrowDown');
  await migrationScope.press('Enter');
  const migrationResources = pa.getByRole('dialog').getByRole('combobox', { name: '允许的内容' });
  await migrationResources.click();
  await pa.getByText('授权文档.txt', { exact: true }).last().click();
  await migrationResources.press('Escape');
  const migrationKind = pa.getByRole('dialog').getByRole('combobox', { name: '内容类型' });
  assert.equal(await migrationKind.isDisabled(), false);
  for (const label of ['会话', '制品', '记忆', '文档']) {
    await migrationKind.click();
    await pa.getByText(label, { exact: true }).last().click();
    assert.equal(
      await pa
        .getByRole('dialog')
        .getByRole('button', { name: '确认授权', exact: true })
        .isDisabled(),
      true
    );
  }
  await migrationResources.click();
  await pa.getByText('授权文档.txt', { exact: true }).last().click();
  await migrationResources.press('Escape');
  report.checks.push('four-handoff-kinds-selectable-and-scope-reset');
  await pa
    .getByRole('dialog')
    .getByText('迁移后本机资源停止写入，对端保留原 ID；撤销授权不会恢复本机写入。', {
      exact: true
    })
    .click();
  await pa.screenshot({
    path: join(evidence, 'migration-authorization-narrow.png'),
    fullPage: true
  });
  assert.ok(await pa.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await pa.getByRole('dialog').getByRole('button', { name: '确认授权', exact: true }).click();
  await pa.getByRole('dialog').waitFor({ state: 'hidden' });
  await pa.reload();
  const migrationGrant = (await post(pa, a, 'status')).pairs
    .flatMap((p) => p.grants)
    .find((g) => g.action === 'resource.handoff');
  assert.deepEqual(migrationGrant.handoff, { resourceKind: 'document', resourceIds: [documentId] });
  assert.equal(migrationGrant.sync, undefined);
  report.checks.push('authority-migration-separate-consent-exact-document-persists');
  for (const action of [
    'files-list',
    'files-receive',
    'transfer-resume',
    'transfer-list',
    'handoff-receive'
  ]) {
    const denied = await pb.request.post(`${b.origin}/api/v1/connectors/devices/lan/${action}`, {
      headers: { origin: b.origin },
      data: {}
    });
    assert.notEqual(denied.status(), 200);
  }
  assert.deepEqual(report.pageErrors, []);
  report.checks.push(
    'independent-accounts',
    'pair-confirmation',
    'content-scope-authorization',
    'persistent-grant',
    'no-human-transfer-actions',
    'no-human-data-plane-routes',
    'narrow-viewport',
    'grant-revocation'
  );
  report.agentExecutionEvidence =
    'tests/peer-files-native.test.ts and tests/peer-delegation-native.test.ts and tests/peer-delegation-complete-native.test.ts (separate isolated native-run acceptance)';
  report.passed = true;
} catch (error) {
  report.failure = error.message;
  for (const [i, p] of (browser?.contexts() ?? []).flatMap((c) => c.pages()).entries())
    await p
      .screenshot({ path: join(evidence, `failure-${i}.png`), fullPage: true })
      .catch(() => {});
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
