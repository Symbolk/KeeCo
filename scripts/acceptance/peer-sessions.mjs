/* global document, innerWidth */
import { acceptancePath } from './acceptance-location.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { URLSearchParams } from 'node:url';
import { createServer } from 'node:net';
import { openConnectedCodingModel } from './connected-coding-model.ts';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-peer-sessions-ui-'));
const evidence = resolve(process.argv[2] ?? '.local/peer-sessions-acceptance');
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
  blockedExternalRequests: [],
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
async function login(host) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) &&
      !['data:', 'blob:'].includes(url.protocol)
    ) {
      report.blockedExternalRequests.push(url.origin);
      return route.abort();
    }
    return route.continue();
  });
  const response = await page.request.post(`${host.origin}/api/v1/auth/local-default`, {
    headers: {
      origin: host.origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.runtime.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(response.status(), 200, await response.text());
  host.page = page;
  host.accountId = (await (await page.request.get(`${host.origin}/api/v1/me`)).json()).accountId;
  return page;
}
async function post(host, path, data) {
  const response = await host.page.request.post(`${host.origin}${path}`, {
    headers: { origin: host.origin },
    data
  });
  assert.ok(response.ok(), await response.text());
  return response.json();
}
const command = (host, action, data = {}) =>
  post(host, `/api/v1/connectors/devices/lan/${action}`, data);
let realModel;
const navigationOnly = process.argv.includes('--navigation-only');
acceptance: try {
  if (!navigationOnly) {
    realModel = await openConnectedCodingModel(
      acceptancePath(),
      process.env.KEECO_ACCEPTANCE_MODEL
    );
    report.realModel = realModel.model.modelId;
  }
  browser = await chromium.launch({ headless: true });
  const a = await boot('phone'),
    b = await boot('computer');
  const page = await login(a);
  await login(b);
  const scopes = await (await page.request.get(`${a.origin}/api/v1/memory/scopes`)).json();
  const personal = scopes.scopes.find((scope) => scope.kind === 'personal');
  const memory = await (
    await page.request.get(
      `${a.origin}/api/v1/memory/document?${new URLSearchParams({ kind: personal.kind, id: personal.id })}`
    )
  ).json();
  await post(a, '/api/v1/memory/document', {
    commandId: newEntityId(),
    expectedRevision: memory.revision,
    scope: { kind: personal.kind, id: personal.id },
    enabled: true,
    private: true,
    memory: {
      text:
        '手机阅读验收内容。\n\n先给结论，再给需要核对的依据。\n\n| 项目 | 偏好 |\n| --- | --- |\n| 讨论 | 保留上下文，不重复提问 |\n\n' +
        '这是一段用于独立验收数据库的长记忆正文。'.repeat(40)
    }
  });
  assert.notEqual(a.accountId, b.accountId);
  for (const host of hosts)
    await command(host, 'configure', {
      label: host.label === 'computer' ? '远端电脑' : '手机',
      interfaceName: 'isolated-loopback',
      address: '127.0.0.1',
      port: 0,
      enabled: true
    });
  const invitation = await command(b, 'invite');
  const { pairingId } = await command(a, 'join', { code: invitation.code });
  await command(b, 'decide', { pairingId, approve: true });
  await command(a, 'sync', { pairingId });
  const target = (await command(b, 'status')).device.deviceId;
  const owner = (
    await b.runtime.runtime.context.sqliteDatabase.query(
      'SELECT a.owner_user_id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=?',
      [b.accountId]
    )
  ).rows[0];
  const sessionId = newEntityId();
  await b.runtime.runtime.context.personalLocalSessions.store.createSession({
    sessionId,
    tenantId: owner.tenant_id,
    workspaceId: configSchema.parse({}).runtime.workspaceId,
    ownerType: 'human',
    ownerId: owner.owner_user_id,
    title: '远端原会话',
    now: new Date()
  });
  const grant = await command(b, 'grant', {
    pairingId,
    resourceId: target,
    action: 'session.access',
    session: { sessionIds: [sessionId], actions: ['read', 'input.submit'] },
    purpose: '会话接入',
    ttlSeconds: 3600
  });
  if (realModel) {
    const provider = await post(b, '/api/v1/model-providers?scope=own', {
      providerKey: 'isolated-session',
      name: '隔离模型',
      baseUrl: realModel.baseUrl,
      apiKey: realModel.apiKey
    });
    const catalog = await post(b, '/api/v1/models?scope=own', {
      providerId: provider.data.id,
      modelId: 'isolated-session',
      name: '隔离模型',
      upstreamModelId: realModel.model.modelId,
      protocol: 'openai.chat'
    });
    await post(b, '/api/self/v1/models/default', { defaultModelId: catalog.data.id });
  }
  await page.goto(`${a.origin}/session`, { waitUntil: 'domcontentloaded' });
  const onboarding = page.getByRole('button', { name: '先看看工作台', exact: true });
  if (await onboarding.isVisible().catch(() => false)) await onboarding.click();
  const address = `${a.origin}/session/${sessionId}?${new URLSearchParams({ device: target, pairing: pairingId, grant: grant.id })}`;
  await page.goto(`${a.origin}/`, { waitUntil: 'domcontentloaded' });
  const welcome = page.getByRole('heading', { name: /欢迎使用 KeeCo|连接你的模型/ }).first();
  await welcome.waitFor({ timeout: 15000 }).catch(() => {});
  if (await welcome.isVisible().catch(() => false)) {
    await page.keyboard.press('Escape');
    await welcome.waitFor({ state: 'hidden' });
  }
  await page.getByRole('button', { name: '远端电脑', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: '远端电脑', exact: true }).click();
  assert.ok(page.url().includes('homeDevice='));
  await page.getByRole('link', { name: '远端原会话', exact: true }).click();
  await page.getByRole('heading', { name: '远端原会话', exact: true }).waitFor({ timeout: 60000 });
  await page.getByPlaceholder('输入消息…').fill('切换设置后保留的草稿');
  await page.getByRole('button', { name: '展开会话历史', exact: true }).click();
  await page.getByRole('link', { name: '设置', exact: true }).click();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('link', { name: '记忆', exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(evidence, `settings-${width}.png`), fullPage: true });
  }
  await page.getByRole('link', { name: '会话偏好', exact: true }).click();
  await page.getByRole('heading', { name: '会话偏好', exact: true }).waitFor();
  await page.getByRole('button', { name: '返回设置', exact: true }).click();
  await page.getByRole('link', { name: '记忆', exact: true }).click();
  await page.getByRole('heading', { name: '记忆', exact: true }).waitFor();
  await page.getByRole('button', { name: '编辑记忆', exact: true }).waitFor();
  await page.getByText('手机阅读验收内容。', { exact: true }).waitFor();
  for (const width of [320, 390, 844, 1280]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(evidence, `memory-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: join(evidence, 'memory-dark.png'), fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: join(evidence, 'memory-390.png'), fullPage: true });
  await page.getByRole('button', { name: '关闭设置', exact: true }).click();
  await page.getByRole('heading', { name: '远端原会话', exact: true }).waitFor();
  assert.equal(await page.getByPlaceholder('输入消息…').inputValue(), '切换设置后保留的草稿');
  report.checks.push(
    'settings-directory-detail-memory-close-restores-remote-session-and-draft-320-390'
  );
  await page.getByRole('button', { name: '展开会话历史', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.sess-root > .sess-main').getBoundingClientRect().left > 250
  );
  await page.screenshot({ path: join(evidence, 'sidebar-390.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => document.querySelector('.sess-root > .sess-main').getBoundingClientRect().left < 1
  );
  await page.getByRole('button', { name: '返回首页', exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get('homeDevice') === target);
  await page.screenshot({ path: join(evidence, 'home-device-390.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '搜索会话', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索此设备会话' }).fill('没有这条会话');
  await page.getByText('没有匹配的会话', { exact: true }).waitFor();
  await page.getByRole('button', { name: '关闭搜索', exact: true }).click();
  await page.getByRole('link', { name: '远端原会话', exact: true }).click();
  await page.getByRole('heading', { name: '远端原会话', exact: true }).waitFor();
  report.checks.push('push-sidebar-keyboard-dismiss-and-device-scoped-search-return');
  if (navigationOnly) {
    assert.deepEqual(report.pageErrors, []);
    report.passed = true;
    break acceptance;
  }
  await page
    .getByPlaceholder('输入消息…')
    .fill('请用一句中文说明为什么手机发消息后应留在同一会话查看电脑的回答，不调用工具。');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page
    .locator('.sess-message[data-role="agent"]')
    .filter({ hasText: /[\u4e00-\u9fff]/ })
    .first()
    .waitFor({ timeout: 180000 });
  assert.ok(
    realModel.calls.some((call) => call.status === 'succeeded'),
    'real authorized model call required'
  );
  report.modelCalls = realModel.calls;
  assert.equal(
    Number(
      (
        await a.runtime.runtime.context.sqliteDatabase.query(
          'SELECT count(*) AS n FROM session_inputs'
        )
      ).rows[0].n
    ),
    0
  );
  report.checks.push(
    '390px-remote-original-session-send-and-answer',
    'independent-accounts-no-local-input-copy'
  );
  await page.screenshot({ path: join(evidence, 'phone-conversation.png'), fullPage: true });
  assert.equal(await page.getByRole('button', { name: '会话操作', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '打开浏览器交互', exact: true }).count(), 0);
  await page.getByPlaceholder('输入消息…').fill('保留未发送草稿');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByPlaceholder('输入消息…').waitFor({ timeout: 60000 });
  await page.getByRole('heading', { name: '远端原会话', exact: true }).waitFor({ timeout: 60000 });
  assert.equal(await page.getByPlaceholder('输入消息…').inputValue(), '保留未发送草稿');
  report.checks.push('reload-restores-device-scoped-draft');
  await page.getByRole('button', { name: '返回首页', exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get('homeDevice') === target);
  await page.getByRole('link', { name: '远端原会话', exact: true }).click();
  await page.getByRole('heading', { name: '远端原会话', exact: true }).waitFor();
  assert.equal(await page.getByPlaceholder('输入消息…').inputValue(), '保留未发送草稿');
  report.checks.push('home-device-filter-return-preserves-target-and-draft');
  const expand = page.getByRole('button', { name: '展开会话历史', exact: true });
  if (await expand.isVisible()) await expand.click();
  await page.getByRole('button', { name: /远端电脑/ }).waitFor({ timeout: 30000 });
  await page.waitForFunction(
    () => document.querySelector('.sess-root > .sess-main').getBoundingClientRect().left > 250
  );
  await page.screenshot({ path: join(evidence, 'phone-device-groups.png'), fullPage: true });
  report.checks.push('device-group-navigation');
  await command(b, 'revoke-grant', { pairingId, grantId: grant.id });
  await page.goto(address, { waitUntil: 'domcontentloaded' });
  await page
    .getByText(/此操作未获授权|无权|授权.*失效|权限.*撤销|无法访问/)
    .first()
    .waitFor({ timeout: 30000 });
  report.checks.push('revoked-access-refused');
  assert.deepEqual(report.pageErrors, []);
  assert.equal(
    await page.getByText('当前任务权限读取失败，切换时将重新核验。', { exact: true }).count(),
    0
  );
  report.passed = true;
} catch (error) {
  report.error = error.stack;
  if (hosts[0]?.page) {
    await hosts[0].page
      .screenshot({ path: join(evidence, 'failure.png'), fullPage: true })
      .catch(() => {});
    report.visibleText = (
      await hosts[0].page
        .locator('body')
        .innerText()
        .catch(() => '')
    ).slice(0, 10000);
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  for (const host of hosts.reverse()) await host.runtime.close();
  await realModel?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
