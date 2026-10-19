import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

let world: Awaited<ReturnType<typeof cloudCredentialWorld>>;
let local: PersonalLocalRuntime | undefined;
let directory = '';
let origin = '',
  cookie = '',
  management = '',
  accountId = '',
  localCookie = '',
  linkId = '',
  deviceId = '';
const tenantId = newEntityId(),
  memberId = newEntityId();
const modelIds: string[] = [];
let calls = 0;
let localOrigin = 'http://127.0.0.1';
const provider = createServer((request, response) => {
  let text = '';
  request.on('data', (chunk) => {
    text += String(chunk);
  });
  request.on('end', () => {
    calls++;
    JSON.parse(text);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        id: 'isolated-response',
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'isolated enterprise result' },
            finish_reason: 'stop'
          }
        ],
        usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
      })
    );
  });
});
const web = (path: string, body?: object, session = cookie) =>
  world.app.inject({
    url: path,
    method: body ? 'POST' : 'GET',
    headers: { cookie: session, origin, host: new URL(origin).host },
    ...(body ? { payload: body } : {})
  });
const admin = (path: string, body?: object) =>
  world.app.inject({
    url: `/api/v1/settings/enterprise-access${path}`,
    method: body ? 'POST' : 'GET',
    headers: {
      cookie: `${cookie}; ${management}`,
      origin,
      host: new URL(origin).host,
      'x-keeco-credential-audience': 'management'
    },
    ...(body ? { payload: body } : {})
  });
const localSend = (path: string, body?: object) =>
  local!.app.inject({
    url: path,
    method: body ? 'POST' : 'GET',
    headers: { cookie: localCookie, origin: localOrigin, host: new URL(localOrigin).host },
    ...(body ? { payload: body } : {})
  });
const revision = async () => (await admin('')).json().policy?.revision ?? 0;
async function enable(ids = modelIds.slice(0, 1)) {
  for (const [action, body] of [
    [
      'save',
      {
        modelIds: ids,
        clients: ['web', 'desktop'],
        memberIds: [],
        allMembers: true,
        lifetimeHours: 24
      }
    ],
    ['verify', {}],
    ['enable', {}]
  ] as const) {
    const response = await admin(`/${action}`, { ...body, revision: await revision() });
    expect(response.statusCode, response.body).toBe(200);
  }
}
async function consent(device?: string, modelId = modelIds[0]!) {
  return web('/api/v1/account/enterprise-access/consent', {
    tenantId,
    modelIds: [modelId],
    revision: await revision(),
    confirmAccountId: accountId,
    ...(device ? { deviceId: device } : {})
  });
}
const useWeb = (session = cookie) =>
  web(
    '/api/self/v1/gateway/chat/completions',
    { model: modelIds[0], messages: [{ role: 'user', content: 'Only isolated test input' }] },
    session
  );
const useDesktop = () =>
  localSend('/api/v1/account/resources/model', {
    connectionId: linkId,
    input: {
      tenantId,
      resourceId: modelIds[0],
      messages: [{ role: 'user', text: 'Only isolated desktop input' }]
    }
  });

async function connectDesktop() {
  // Real desktop start -> Web inspect/approve -> host consumes credential.
  const start = await localSend('/api/v1/account/connection/authorization/start', { origin });
  expect(start.statusCode, start.body).toBe(200);
  const inspected = await web('/api/v1/account/device-authorization/inspect', {
    code: start.json().userCode
  });
  expect(inspected.statusCode, inspected.body).toBe(200);
  const approved = await web('/api/v1/account/device-authorization/approve', {
    code: start.json().userCode,
    confirmAccountId: accountId
  });
  expect(approved.statusCode, approved.body).toBe(200);
  const completed = await localSend('/api/v1/account/connection/authorization/status', {});
  expect(completed.json().state, completed.body).toBe('connected');
  const connection = (await localSend('/api/v1/account/connection'))
    .json()
    .connections.find((item: { state: string }) => item.state === 'connected');
  linkId = connection.id;
  deviceId = connection.deviceId;
}

beforeAll(async () => {
  world = await cloudCredentialWorld();
  origin = await world.app.listen({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const address = provider.address();
  if (!address || typeof address === 'string') throw Error('missing provider');
  const register = await web(
    '/api/v1/auth/register',
    { email: 'enterprise-loop@example.test', password: 'isolated-enterprise-password-123' },
    ''
  );
  expect(register.statusCode, register.body).toBe(201);
  cookie = world.cookieOf(register);
  accountId = register.json().accountId;
  const created = await web('/api/v1/model-providers?scope=own', {
    providerKey: 'enterprise-loop',
    name: 'Isolated model service',
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    apiKey: 'isolated-not-a-real-key'
  });
  expect(created.statusCode, created.body).toBe(201);
  for (const name of ['基础模型', '扩展模型']) {
    const response = await web('/api/v1/models?scope=own', {
      providerId: created.json().data.id,
      modelId: `isolated-${modelIds.length}`,
      upstreamModelId: 'isolated',
      displayName: name,
      protocol: 'openai.chat',
      pricing: { currency: 'CNY', inputPer1k: '0.01', outputPer1k: '0.02' }
    });
    expect(response.statusCode, response.body).toBe(201);
    modelIds.push(response.json().data.id);
  }
  await world.pool.query(
    "INSERT INTO identity_tenants(id,name,kind,status) VALUES($1,'隔离验收企业','organization','active')",
    [tenantId]
  );
  await world.pool.query(
    `INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at)
    VALUES($1,$2,'member-loop@example.test','验收成员','active','["tenant_admin"]','!',now(),now())`,
    [memberId, tenantId]
  );
  await world.pool.query(
    "INSERT INTO identity_user_roles(user_id,role_id) SELECT $1,id FROM identity_roles WHERE code='tenant_admin' AND NOT deleted",
    [memberId]
  );
  await world.pool.query(
    'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,$3)',
    [memberId, accountId, tenantId]
  );
  // Isolated fixture only. Real management config references existing enterprise models.
  await world.pool.query('UPDATE model_providers SET tenant_id=$1,owner_user_id=NULL WHERE id=$2', [
    tenantId,
    created.json().data.id
  ]);
  await world.pool.query(
    'UPDATE models SET tenant_id=$1,owner_user_id=NULL WHERE id=ANY($2::text[])',
    [tenantId, modelIds]
  );
  await world.pool.query(
    'UPDATE model_routes SET tenant_id=$1 WHERE model_catalog_id=ANY($2::text[])',
    [tenantId, modelIds]
  );
  const issued = await web('/api/v1/auth/management-session', {
    tenantId,
    password: 'isolated-enterprise-password-123'
  });
  expect(issued.statusCode, issued.body).toBe(200);
  management = world.cookieOf(issued, true);

  directory = await mkdtemp(join(tmpdir(), 'keeco-enterprise-loop-'));
  const key = randomBytes(32);
  const reservation = createServer();
  await new Promise<void>((done) => reservation.listen(0, '127.0.0.1', done));
  const localAddress = reservation.address();
  if (!localAddress || typeof localAddress === 'string') throw Error('missing local port');
  const localPort = localAddress.port;
  await new Promise<void>((done) => reservation.close(() => done()));
  localOrigin = `http://127.0.0.1:${localPort}`;
  local = await startPersonalLocal(
    configSchema.parse({
      server: { port: localPort },
      logging: { level: 'silent' },
      personal: { dataRoot: join(directory, 'data') },
      artifacts: { directory: join(directory, 'attachments') },
      identity: { mode: 'local-default', localOrigin, cookieName: 'isolated_enterprise_loop' }
    }),
    {
      hostKey: {
        id: 'isolated-enterprise',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      },
      admissionRuns: true,
      staticRoot: resolve('dist/client')
    }
  );
  const login = await local.accounts.localDefault({
    ip: null,
    userAgent: 'Isolated enterprise desktop'
  });
  localCookie = `isolated_enterprise_loop=${login.login.token}`;
  await connectDesktop();
}, 60_000);
afterAll(async () => {
  try {
    await local?.close();
  } finally {
    try {
      await world?.close();
    } finally {
      await new Promise<void>((resolve) => provider.close(() => resolve()));
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
});

it('requires management credentials, versioned config, ready resources and same-origin writes', async () => {
  expect((await web('/api/v1/settings/enterprise-access')).statusCode).toBe(403);
  const empty = await admin('/save', {
    revision: 0,
    modelIds: [],
    clients: ['web', 'desktop'],
    allMembers: false,
    memberIds: [],
    lifetimeHours: 24
  });
  expect(empty.statusCode, empty.body).toBe(200);
  expect((await admin('/verify', { revision: await revision() })).statusCode).toBe(409);
  expect((await admin('/enable', { revision: await revision() })).statusCode).toBe(409);
  expect(
    (
      await admin('/save', {
        revision: 0,
        modelIds,
        clients: ['web'],
        allMembers: true,
        memberIds: [],
        lifetimeHours: 24
      })
    ).statusCode
  ).toBe(409);
  await enable();
  const cross = await world.app.inject({
    method: 'POST',
    url: '/api/v1/account/enterprise-access/consent',
    headers: { cookie, origin: 'https://invalid.example', host: new URL(origin).host },
    payload: {}
  });
  expect(cross.statusCode).toBe(403);
});
it('connects without granting model use, then scopes consent to this Web session and desktop separately', async () => {
  const before = calls;
  expect((await useWeb()).statusCode).toBeGreaterThanOrEqual(400);
  expect((await useDesktop()).statusCode).toBeGreaterThanOrEqual(400);
  expect(calls).toBe(before);
  const approved = await consent();
  expect(approved.statusCode, approved.body).toBe(200);
  const result = await useWeb();
  expect(result.statusCode, result.body).toBe(200);
  expect(calls).toBe(before + 1);
  expect((await useDesktop()).statusCode).toBeGreaterThanOrEqual(400);
  const login = await web(
    '/api/v1/auth/login',
    { email: 'enterprise-loop@example.test', password: 'isolated-enterprise-password-123' },
    ''
  );
  expect((await useWeb(world.cookieOf(login))).statusCode).toBeGreaterThanOrEqual(400);
  expect((await consent(deviceId)).statusCode).toBe(200);
  const desktop = await useDesktop();
  expect(desktop.statusCode, desktop.body).toBe(200);
  expect(calls).toBe(before + 2);
  expect(desktop.json().text).toBe('isolated enterprise result');
});
it('rejects cross-account/device/resource approval and account changes', async () => {
  expect((await consent(newEntityId())).statusCode).toBe(403);
  expect((await consent(undefined, modelIds[1]!)).statusCode).toBe(403);
  const changed = await web('/api/v1/account/enterprise-access/consent', {
    tenantId,
    modelIds: [modelIds[0]],
    revision: await revision(),
    confirmAccountId: newEntityId()
  });
  expect(changed.statusCode).toBe(409);
  const other = await web(
    '/api/v1/auth/register',
    { email: 'enterprise-other@example.test', password: 'isolated-enterprise-password-123' },
    ''
  );
  expect(
    (
      await web(
        `/api/v1/account/enterprise-access?deviceId=${deviceId}`,
        undefined,
        world.cookieOf(other)
      )
    ).statusCode
  ).toBe(403);
});
it('adds a model without expanding existing consent or discarding unchanged grants', async () => {
  const previous = (await web('/api/v1/account/enterprise-access'))
    .json()
    .grants.filter((g: { inactive: boolean }) => !g.inactive);
  await enable(modelIds);
  const view = (await web('/api/v1/account/enterprise-access')).json();
  expect(view.enterprises[0].models).toHaveLength(2);
  expect(view.grants.filter((g: { inactive: boolean }) => !g.inactive)).toEqual(previous);
  const used = await useWeb();
  expect(used.statusCode, used.body).toBe(200);
  const second = await web('/api/self/v1/gateway/chat/completions', {
    model: modelIds[1],
    messages: [{ role: 'user', content: 'isolated' }]
  });
  expect(second.statusCode).toBeGreaterThanOrEqual(400);
  expect((await consent(undefined, modelIds[1]!)).statusCode).toBe(200);
});
it('revokes the chosen client only and rejects old consent after disable/re-enable', async () => {
  const view = (await web(`/api/v1/account/enterprise-access?deviceId=${deviceId}`)).json();
  const grant = view.grants.find((g: { inactive: boolean }) => !g.inactive);
  const revoked = await web(`/api/v1/account/enterprise-access/${grant.id}/revoke`, {});
  expect(revoked.json()).toEqual({ state: 'revoked', serverConfirmed: true });
  const before = calls;
  expect((await useDesktop()).statusCode).toBeGreaterThanOrEqual(400);
  expect(calls).toBe(before);
  expect((await useWeb()).statusCode).toBe(200);
  expect((await admin('/disable', { revision: await revision() })).statusCode).toBe(200);
  expect((await useWeb()).statusCode).toBeGreaterThanOrEqual(400);
  await enable(modelIds);
  expect((await useWeb()).statusCode).toBeGreaterThanOrEqual(400);
  expect((await consent()).statusCode).toBe(200);
});
it('keeps consent revoked after a member leaves and rejoins, without changing their account or local data', async () => {
  const accounts = (
    await local!.runtime.context.sqliteDatabase.query('SELECT * FROM identity_accounts ORDER BY id')
  ).rows;
  await world.pool.query(
    "UPDATE identity_account_memberships SET status='left',left_at=now() WHERE user_id=$1",
    [memberId]
  );
  expect((await useWeb()).statusCode).toBeGreaterThanOrEqual(400);
  await world.pool.query(
    "UPDATE identity_account_memberships SET status='linked',left_at=NULL,linked_at=now() WHERE user_id=$1",
    [memberId]
  );
  expect((await useWeb()).statusCode).toBeGreaterThanOrEqual(400);
  expect((await consent()).statusCode).toBe(200);
  expect((await useWeb()).statusCode).toBe(200);
  expect((await web('/api/v1/account/enterprise-access')).json().accountId).toBe(accountId);
  expect(
    (
      await local!.runtime.context.sqliteDatabase.query(
        'SELECT * FROM identity_accounts ORDER BY id'
      )
    ).rows
  ).toEqual(accounts);
});

it('does not restore old consent after device or enterprise reactivation, or lifetime expansion', async () => {
  expect((await consent(deviceId)).statusCode).toBe(200);
  await world.pool.query('UPDATE identity_login_devices SET blocked_at=now() WHERE id=$1', [
    deviceId
  ]);
  expect((await useDesktop()).statusCode).toBeGreaterThanOrEqual(400);
  await world.pool.query('UPDATE identity_login_devices SET blocked_at=NULL WHERE id=$1', [
    deviceId
  ]);
  expect((await useDesktop()).statusCode).toBeGreaterThanOrEqual(400);
  await world.pool.query("UPDATE identity_tenants SET status='suspended' WHERE id=$1", [tenantId]);
  await world.pool.query("UPDATE identity_tenants SET status='active' WHERE id=$1", [tenantId]);
  expect((await useWeb()).statusCode).toBeGreaterThanOrEqual(400);
  expect((await consent()).statusCode).toBe(200);
  await world.pool.query(
    "UPDATE identity_enterprise_model_consents SET created_at=now()-interval '2 hours' WHERE account_id=$1 AND revoked_at IS NULL",
    [accountId]
  );
  expect(
    (
      await admin('/save', {
        revision: await revision(),
        modelIds,
        clients: ['web', 'desktop'],
        allMembers: true,
        memberIds: [],
        lifetimeHours: 1
      })
    ).statusCode
  ).toBe(200);
  await enable(modelIds);
  expect((await useWeb()).statusCode).toBeGreaterThanOrEqual(400);
});

it.skipIf(process.env.KEECO_ENTERPRISE_BROWSER !== '1')(
  'verifies administrator, Web consent and desktop handoff pages in a real browser',
  async () => {
    // A blocked device is also stopped by the local host. Reconnect explicitly;
    // changing its server row must never silently revive the local connection.
    await connectDesktop();
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const evidence = resolve('.local/enterprise-access-acceptance');
    await mkdir(evidence, { recursive: true });
    const pageErrors: string[] = [];
    try {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1080 },
        reducedMotion: 'reduce'
      });
      await context.addCookies(
        [cookie, management].map((value) => ({
          name: value.slice(0, value.indexOf('=')),
          value: value.slice(value.indexOf('=') + 1),
          url: origin,
          httpOnly: true,
          sameSite: 'Lax' as const
        }))
      );
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(`${origin}/tenant/enterprise-integration?tid=${tenantId}`);
      const settings = page.getByRole('region', { name: '企业应用接入' });
      await settings.getByRole('heading', { name: '企业应用接入' }).waitFor();
      await settings.getByRole('button', { name: '更多接入操作' }).click();
      await page.getByRole('menuitem', { name: '停用接入', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: '停用并撤销授权' }).click();
      await settings.getByText('已停用', { exact: true }).waitFor();
      await settings.getByRole('button', { name: '重新配置' }).click();
      await page
        .getByRole('dialog')
        .getByRole('spinbutton', { name: '授权期限（小时）' })
        .fill('12');
      await page
        .getByRole('dialog')
        .screenshot({ path: join(evidence, 'admin-editor.png'), animations: 'disabled' });
      await page.getByRole('dialog').getByRole('button', { name: '保存并校验' }).click();
      await settings.getByText('待启用', { exact: true }).waitFor();
      await settings.getByRole('button', { name: '启用接入', exact: true }).click();
      await settings.getByText('已启用', { exact: true }).waitFor();
      await settings.getByRole('heading', { name: '企业应用接入' }).scrollIntoViewIfNeeded();
      await page.screenshot({
        path: join(evidence, 'admin-enabled.png'),
        fullPage: true,
        animations: 'disabled'
      });
      await page.goto(`${origin}/enterprise/authorizations`);
      const enterprise = page.getByRole('region', { name: '隔离验收企业' });
      await enterprise.getByRole('button', { name: '授权使用' }).first().click();
      await page.getByRole('dialog').getByText('当前 Web 会话', { exact: true }).waitFor();
      await page
        .getByRole('dialog')
        .screenshot({ path: join(evidence, 'web-consent.png'), animations: 'disabled' });
      await page.getByRole('dialog').getByRole('button', { name: '允许本次申请' }).click();
      await enterprise.getByRole('button', { name: '撤销授权' }).waitFor();
      expect((await useWeb()).statusCode).toBe(200);
      await enterprise.getByRole('button', { name: '撤销授权' }).click();
      await page.getByRole('dialog').getByRole('button', { name: '撤销此授权' }).click();
      await enterprise.getByRole('button', { name: '授权使用' }).first().waitFor();
      expect((await useWeb()).statusCode).toBeGreaterThanOrEqual(400);
      const targetView = await web(`/api/v1/account/enterprise-access?deviceId=${deviceId}`);
      expect(targetView.statusCode, targetView.body).toBe(200);
      await page.goto(`${origin}/enterprise/authorizations?deviceId=${deviceId}`);
      await page.screenshot({
        path: join(evidence, 'desktop-before-consent.png'),
        fullPage: true,
        animations: 'disabled'
      });
      await enterprise.getByRole('button', { name: '授权使用' }).first().click();
      await page.getByRole('dialog').getByRole('button', { name: '允许本次申请' }).click();
      await enterprise.getByRole('button', { name: '撤销授权' }).waitFor();
      const desktopUse = await useDesktop();
      expect(desktopUse.statusCode, desktopUse.body).toBe(200);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: join(evidence, 'desktop-authorization-mobile-layout.png'),
        fullPage: true
      });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true);
      const localContext = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
      const localPage = await localContext.newPage();
      localPage.on('pageerror', (error) => pageErrors.push(error.message));
      await localPage.goto(`${localOrigin}/profile/connections`);
      const target = localPage.getByRole('link', { name: '查看与管理企业授权' });
      await target.waitFor();
      expect(await target.getAttribute('href')).toBe(
        `${origin}/enterprise/authorizations?deviceId=${deviceId}`
      );
      await localPage.screenshot({
        path: join(evidence, 'local-desktop-connections.png'),
        fullPage: true
      });
      expect(pageErrors).toEqual([]);
    } finally {
      await browser.close();
    }
  },
  90_000
);
