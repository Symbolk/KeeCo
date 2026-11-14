import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { hashSessionToken } from '@keeco/identity';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';
import { createModelProviderFetch } from '@keeco/model-gateway';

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
    url: path,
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
async function grant(
  scope: 'user' | 'team' | 'tenant' = 'user',
  subjectId = memberId,
  modelCatalogId = modelIds[0]!
) {
  const response = await admin('/api/v1/model-grants', { modelCatalogId, scope, subjectId });
  expect(response.statusCode, response.body).toBe(201);
  return response.json().data.id as string;
}
async function revoke(id: string) {
  const response = await admin('/api/v1/model-grants/delete?id=' + id, {});
  expect(response.statusCode, response.body).toBe(200);
}
async function deniedBoth() {
  const before = calls;
  expect((await useWeb()).statusCode).toBeGreaterThanOrEqual(400);
  expect((await useDesktop()).statusCode).toBeGreaterThanOrEqual(400);
  expect(calls).toBe(before);
}
async function allowedBoth() {
  const before = calls;
  const webResult = await useWeb();
  expect(webResult.statusCode, webResult.body).toBe(200);
  const desktopResult = await useDesktop();
  expect(desktopResult.statusCode, desktopResult.body).toBe(200);
  expect(desktopResult.json().text).toBe('isolated enterprise result');
  expect(calls).toBe(before + 2);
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
  world = await cloudCredentialWorld({
    modelProviderFetch: createModelProviderFetch({ allowPrivate: true })
  });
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
      name: name,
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
  const profile = await web('/api/v1/me');
  expect(profile.statusCode, profile.body).toBe(200);
  expect(profile.json().principal.memberships).toContainEqual({
    tenantId,
    tenantName: '隔离验收企业',
    role: 'tenant_admin',
    state: 'active'
  });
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
  const login = await local.owners.bootstrap({
    ip: null,
    userAgent: 'Isolated enterprise desktop'
  });
  localCookie = `isolated_enterprise_loop=${login.token}`;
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

it('keeps device connection separate from resource grants and retires client self-consent', async () => {
  await deniedBoth();
  expect(
    (
      await web('/api/v1/model-grants', {
        modelCatalogId: modelIds[0],
        scope: 'user',
        subjectId: memberId
      })
    ).statusCode
  ).toBe(403);
  expect(
    (
      await web('/api/v1/account/enterprise-access/consent', {
        tenantId,
        modelIds,
        confirmAccountId: accountId
      })
    ).statusCode
  ).toBe(410);
  expect((await admin('/api/v1/settings/enterprise-access/save', {})).statusCode).toBe(410);
  const invalid = await admin('/api/v1/model-grants', {
    modelCatalogId: modelIds[0],
    scope: 'user',
    subjectId: newEntityId()
  });
  expect(invalid.statusCode, invalid.body).toBe(400);
  await deniedBoth();
});
it('keeps personal models usable and does not treat old client consent as an administrator grant', async () => {
  const personalProvider = await web('/api/v1/model-providers?scope=own', {
    providerKey: 'isolated-personal',
    name: 'Personal',
    baseUrl: 'https://example.invalid/v1'
  });
  expect(personalProvider.statusCode, personalProvider.body).toBe(201);
  const personal = await web('/api/v1/models?scope=own', {
    providerId: personalProvider.json().data.id,
    modelId: 'personal-model',
    upstreamModelId: 'personal-model',
    name: '个人模型',
    protocol: 'openai.chat'
  });
  expect(personal.statusCode, personal.body).toBe(201);
  const own = await web('/api/v1/models/available');
  expect(own.json().data.some((item: { id: string }) => item.id === personal.json().data.id)).toBe(
    true
  );
  // Historical experiment data remains stored, but is no longer an authority.
  const policyId = newEntityId();
  await world.pool.query(
    `INSERT INTO identity_enterprise_access_policies(id,tenant_id,status,model_ids,all_members,lifetime_hours)
    VALUES($1,$2,'enabled',$3::jsonb,true,24)`,
    [policyId, tenantId, JSON.stringify(modelIds)]
  );
  await world.pool.query(
    `INSERT INTO identity_enterprise_model_consents(id,policy_id,account_id,client_kind,client_id,model_id,epoch,expires_at)
    VALUES($1,$2,$3,'desktop',$4,$5,1,now()+interval '1 day')`,
    [newEntityId(), policyId, accountId, deviceId, modelIds[0]]
  );
  await deniedBoth();
  await world.pool.query(
    "UPDATE identity_enterprise_access_policies SET status='disabled' WHERE id=$1",
    [policyId]
  );
  const id = await grant();
  await allowedBoth();
  await revoke(id);
  const after = await web('/api/v1/models/available');
  expect(
    after.json().data.some((item: { id: string }) => item.id === personal.json().data.id)
  ).toBe(true);
});
it('uses one admin grant in Web and desktop, then denies both after revocation without another consent', async () => {
  const id = await grant();
  await allowedBoth();
  // A new browser session inherits the same admin grant, not a per-session consent.
  const login = await web(
    '/api/v1/auth/login',
    { email: 'enterprise-loop@example.test', password: 'isolated-enterprise-password-123' },
    ''
  );
  expect((await useWeb(world.cookieOf(login))).statusCode).toBe(200);
  const otherModel = await web('/api/self/v1/gateway/chat/completions', {
    model: modelIds[1],
    messages: [{ role: 'user', content: 'isolated' }]
  });
  expect(otherModel.statusCode).toBeGreaterThanOrEqual(400);
  expect((await web('/api/v1/model-grants/delete?id=' + id, {})).statusCode).toBe(403);
  await revoke(id);
  await deniedBoth();
  expect((await useWeb(world.cookieOf(login))).statusCode).toBeGreaterThanOrEqual(400);
});
it('checks live membership, enterprise state and cross-account access without changing personal data', async () => {
  const accounts = (
    await local!.runtime.context.sqliteDatabase.query('SELECT * FROM identity_accounts ORDER BY id')
  ).rows;
  const id = await grant();
  const other = await web(
    '/api/v1/auth/register',
    { email: 'enterprise-other@example.test', password: 'isolated-enterprise-password-123' },
    ''
  );
  expect((await useWeb(world.cookieOf(other))).statusCode).toBeGreaterThanOrEqual(400);
  await world.pool.query("UPDATE identity_users SET status='suspended' WHERE id=$1", [memberId]);
  await deniedBoth();
  await world.pool.query("UPDATE identity_users SET status='active' WHERE id=$1", [memberId]);
  await allowedBoth();
  await world.pool.query("UPDATE identity_tenants SET status='suspended' WHERE id=$1", [tenantId]);
  await deniedBoth();
  await world.pool.query("UPDATE identity_tenants SET status='active' WHERE id=$1", [tenantId]);
  await world.pool.query(
    "UPDATE identity_account_memberships SET status='left',left_at=now() WHERE user_id=$1",
    [memberId]
  );
  await deniedBoth();
  await world.pool.query(
    "UPDATE identity_account_memberships SET status='linked',left_at=NULL WHERE user_id=$1",
    [memberId]
  );
  await revoke(id);
  expect(
    (
      await local!.runtime.context.sqliteDatabase.query(
        'SELECT * FROM identity_accounts ORDER BY id'
      )
    ).rows
  ).toEqual(accounts);
});
it('honors existing team pool inheritance and tenant grants, including overlapping member grants', async () => {
  const parent = newEntityId(),
    child = newEntityId();
  await world.pool.query("INSERT INTO teams(id,tenant_id,name) VALUES($1,$2,'隔离父团队')", [
    parent,
    tenantId
  ]);
  await world.pool.query(
    "INSERT INTO teams(id,tenant_id,name,parent_team_id) VALUES($1,$2,'隔离子团队',$3)",
    [child, tenantId, parent]
  );
  await world.pool.query('INSERT INTO team_members(team_id,user_id) VALUES($1,$2)', [
    child,
    memberId
  ]);
  const tenantGrant = await grant('tenant', tenantId);
  await allowedBoth();
  const parentGrant = await grant('team', parent, modelIds[1]!);
  // Configured team pool replaces the tenant pool.
  await deniedBoth();
  const childGrant = await grant('team', child);
  await allowedBoth();
  const direct = await grant();
  await revoke(childGrant);
  await allowedBoth(); // direct member grant survives team grant removal
  await revoke(direct);
  await deniedBoth();
  await revoke(parentGrant);
  await allowedBoth(); // no configured team pool: tenant pool applies
  await revoke(tenantGrant);
  await deniedBoth();
  await world.pool.query('DELETE FROM team_members WHERE team_id=$1', [child]);
});
it('follows model visibility after a team membership change and keeps the same account', async () => {
  const accounts = (await world.pool.query('SELECT id FROM identity_accounts ORDER BY id')).rows;
  const users = (
    await world.pool.query('SELECT id FROM identity_users WHERE tenant_id=$1 ORDER BY id', [
      tenantId
    ])
  ).rows;
  const source = newEntityId();
  const target = newEntityId();
  let sourceGrant = '';
  let targetGrant = '';
  try {
    await world.pool.query(
      "INSERT INTO teams(id,tenant_id,name,created_by) VALUES($1,$2,'授权来源',$3),($4,$2,'授权目标',$3)",
      [source, tenantId, memberId, target]
    );
    await world.pool.query(
      'INSERT INTO team_members(team_id,user_id,is_primary,added_by) VALUES($1,$2,true,$2)',
      [source, memberId]
    );
    sourceGrant = await grant('team', source);
    await allowedBoth();
    const removed = await admin('/api/v1/teams/members/delete', {
      teamId: source,
      userId: memberId
    });
    expect(removed.statusCode, removed.body).toBe(200);
    await deniedBoth();
    targetGrant = await grant('team', target);
    await deniedBoth();
    const added = await admin('/api/v1/teams/members?teamId=' + target, { userIds: [memberId] });
    expect(added.statusCode, added.body).toBe(201);
    await allowedBoth();
    expect((await world.pool.query('SELECT id FROM identity_accounts ORDER BY id')).rows).toEqual(
      accounts
    );
    expect(
      (
        await world.pool.query('SELECT id FROM identity_users WHERE tenant_id=$1 ORDER BY id', [
          tenantId
        ])
      ).rows
    ).toEqual(users);
  } finally {
    if (sourceGrant) await world.pool.query('DELETE FROM model_grants WHERE id=$1', [sourceGrant]);
    if (targetGrant) await world.pool.query('DELETE FROM model_grants WHERE id=$1', [targetGrant]);
    await world.pool.query('DELETE FROM team_members WHERE team_id=ANY($1::text[])', [
      [source, target]
    ]);
    await world.pool.query('DELETE FROM teams WHERE id=ANY($1::text[])', [[source, target]]);
  }
});
it('disconnects only the selected device while preserving the admin grant and Web use', async () => {
  const id = await grant();
  await allowedBoth();
  const disconnected = await localSend(`/api/v1/account/connection/${linkId}/revoke`, {});
  expect(disconnected.statusCode, disconnected.body).toBe(200);
  const before = calls;
  expect((await useDesktop()).statusCode).toBeGreaterThanOrEqual(400);
  expect(calls).toBe(before);
  expect((await useWeb()).statusCode).toBe(200);
  expect(
    (await admin('/api/v1/model-grants')).json().data.some((item: { id: string }) => item.id === id)
  ).toBe(true);
  await connectDesktop();
  await allowedBoth();
  await revoke(id);
});

it.skipIf(process.env.KEECO_ENTERPRISE_BROWSER !== '1')(
  'accepts real admin assignment/revocation and connected desktop UI in an isolated browser',
  async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const evidence = resolve('.local/enterprise-access-acceptance');
    await mkdir(evidence, { recursive: true });
    const errors: string[] = [];
    try {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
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
      page.setDefaultTimeout(15000);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${origin}/tenant/enterprise-integration?tid=${tenantId}`);
      const settings = page.getByRole('region', { name: '成员与权限' });
      await settings.waitFor({ timeout: 30000 });
      await settings.getByRole('button', { name: '分配权限' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('combobox', { name: '授权对象' }).click();
      await page.getByText('验收成员 · member-loop@example.test', { exact: true }).click();
      await dialog.getByRole('combobox', { name: '企业模型' }).click();
      await page.getByText('基础模型', { exact: true }).last().click();
      await dialog.screenshot({ path: join(evidence, 'admin-assign.png'), animations: 'disabled' });
      await dialog.getByRole('button', { name: '保存授权' }).click();
      await settings.getByRole('button', { name: '撤销验收成员的基础模型权限' }).waitFor();
      await allowedBoth();
      await dialog.waitFor({ state: 'hidden' });
      await page
        .getByText('权限已分配，Web 和已连接设备按同一权限使用', { exact: true })
        .waitFor({ state: 'hidden' });
      await page.screenshot({
        path: join(evidence, 'admin-permissions.png'),
        fullPage: true,
        animations: 'disabled'
      });
      const localContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const localPage = await localContext.newPage();
      localPage.on('pageerror', (error) => errors.push(error.message));
      await localPage.goto(`${localOrigin}/profile/connections`);
      await localPage.getByRole('button', { name: '查看隔离验收企业授权资源' }).click();
      await localPage.getByRole('dialog').getByText('基础模型', { exact: true }).waitFor();
      await localPage.getByRole('button', { name: '刷新资源' }).hover();
      await localPage.screenshot({
        path: join(evidence, 'desktop-resources.png'),
        fullPage: true,
        animations: 'disabled'
      });
      expect(await localPage.getByRole('link', { name: /申请或管理模型授权/ }).count()).toBe(0);
      await page.bringToFront();
      await settings.getByRole('button', { name: '撤销验收成员的基础模型权限' }).click();
      await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await allowedBoth();
      await settings.getByRole('button', { name: '撤销验收成员的基础模型权限' }).click();
      await page.getByRole('dialog').getByRole('button', { name: '确认撤销' }).hover();
      // Visibility checks alone accept opacity:0 during rc-motion's start frame.
      // Wait for the actual painted confirmation before recording visual evidence.
      await page.waitForFunction(() => {
        const modal = document.querySelector('.ant-modal.keeco-overlay-modal');
        return (
          modal &&
          getComputedStyle(modal).opacity === '1' &&
          !modal.className.includes('ant-zoom-enter-start')
        );
      });
      await page.screenshot({
        path: join(evidence, 'admin-revoke.png'),
        fullPage: true
      });
      await page.getByRole('dialog').getByRole('button', { name: '确认撤销' }).click();
      await settings.getByText('还未分配模型权限').waitFor();
      await deniedBoth();
      await localPage.bringToFront();
      await localPage.getByRole('button', { name: '刷新资源' }).click();
      await localPage.getByText('暂无获授权的模型').waitFor();
      await page.bringToFront();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page.getByText('此项授权已撤销', { exact: true }).waitFor({ state: 'hidden' });
      await page.screenshot({
        path: join(evidence, 'admin-mobile.png'),
        fullPage: true,
        animations: 'disabled'
      });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true);
      await page.goto(`${origin}/enterprise/authorizations`);
      await page.waitForURL('**/profile/connections');
      expect(errors).toEqual([]);
    } catch (error) {
      for (const [index, page] of browser
        .contexts()
        .flatMap((context) => context.pages())
        .entries()) {
        await page.screenshot({ path: join(evidence, `failure-${index}.png`), fullPage: true });
        console.error('Isolated browser failure:', page.url(), errors);
      }
      throw error;
    } finally {
      await browser.close();
    }
  },
  90000
);

it.skipIf(process.env.KEECO_ENTERPRISE_BROWSER !== '1')(
  'recovers network errors, replaces expired codes and re-inspects changed accounts in the real UI',
  async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const evidence = resolve('.local/enterprise-access-acceptance');
    await mkdir(evidence, { recursive: true });
    const errors: string[] = [];
    try {
      expect((await localSend(`/api/v1/account/connection/${linkId}/revoke`, {})).statusCode).toBe(
        200
      );
      const desktopContext = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
        reducedMotion: 'reduce'
      });
      const desktop = await desktopContext.newPage();
      desktop.setDefaultTimeout(15000);
      desktop.on('pageerror', (error) => errors.push(error.message));
      let networkFailure = true;
      // Explicit transport fault injection; all successful requests hit the isolated host.
      await desktop.route('**/api/v1/account/connection/authorization/status*', (route) =>
        networkFailure ? route.abort('internetdisconnected') : route.continue()
      );
      await desktop.goto(`${localOrigin}/profile/connections`);
      await desktop.getByRole('button', { name: '重新连接账号' }).click();
      const dialog = desktop.getByRole('dialog');
      await dialog.getByLabel('KeeCo Web 地址').fill(origin);
      const started = desktop.waitForResponse((response) =>
        response.url().includes('/authorization/start')
      );
      await dialog.getByRole('button', { name: '生成设备授权码' }).click();
      const first = await (await started).json();
      await dialog.getByText('暂时无法确认连接状态', { exact: true }).waitFor();
      await desktop.screenshot({
        path: join(evidence, 'device-network-retry.png'),
        fullPage: true
      });
      networkFailure = false;
      await dialog.getByRole('button', { name: '重新核验' }).click();
      await dialog.getByText('等待你在 Web 确认授权…', { exact: true }).waitFor();

      await world.pool.query(
        "UPDATE identity_device_authorization_requests SET expires_at=now()-interval '1 second' WHERE user_code_hash=$1",
        [hashSessionToken(first.userCode.replaceAll('-', ''))]
      );
      await dialog.getByText('设备授权码已过期', { exact: true }).waitFor();
      expect(await dialog.getByLabel('设备授权码', { exact: true }).count()).toBe(0);
      expect(await dialog.getByRole('link', { name: '打开 KeeCo Web 授权' }).count()).toBe(0);
      await desktop.screenshot({ path: join(evidence, 'device-expired.png'), fullPage: true });
      await desktop.setViewportSize({ width: 390, height: 844 });
      expect(
        await desktop.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true);
      await desktop.screenshot({
        path: join(evidence, 'device-expired-mobile.png'),
        fullPage: true
      });
      await desktop.setViewportSize({ width: 1440, height: 1000 });
      const restarted = desktop.waitForResponse((response) =>
        response.url().includes('/authorization/start')
      );
      await dialog.getByRole('button', { name: '重新生成授权码' }).click();
      const second = await (await restarted).json();
      expect(second.userCode).not.toBe(first.userCode);
      expect(
        (await web('/api/v1/account/device-authorization/inspect', { code: first.userCode }))
          .statusCode
      ).toBe(409);

      const context = await browser.newContext({
        viewport: { width: 1000, height: 900 },
        reducedMotion: 'reduce'
      });
      const setCookie = (value: string) =>
        context.addCookies([
          {
            name: value.slice(0, value.indexOf('=')),
            value: value.slice(value.indexOf('=') + 1),
            url: origin,
            httpOnly: true,
            sameSite: 'Lax'
          }
        ]);
      await setCookie(cookie);
      const webPage = await context.newPage();
      webPage.setDefaultTimeout(15000);
      webPage.on('pageerror', (error) => errors.push(error.message));
      await webPage.goto(`${origin}/device/authorize`);
      await webPage
        .getByLabel('授权码第 1 位', { exact: true })
        .fill(second.userCode.replaceAll('-', ''));
      await webPage.getByRole('button', { name: '核验设备' }).click();
      await webPage.getByRole('button', { name: '确认授权此设备' }).waitFor();
      const other = await web(
        '/api/v1/auth/login',
        {
          email: 'enterprise-other@example.test',
          password: 'isolated-enterprise-password-123'
        },
        ''
      );
      expect(other.statusCode, other.body).toBe(200);
      await setCookie(world.cookieOf(other));
      await webPage.getByRole('button', { name: '确认授权此设备' }).click();
      await webPage.getByText('登录账号已变化，请重新核验设备。', { exact: true }).waitFor();
      expect(await webPage.getByRole('button', { name: '确认授权此设备' }).count()).toBe(0);
      await webPage.screenshot({
        path: join(evidence, 'device-account-changed.png'),
        fullPage: true
      });
      await webPage.setViewportSize({ width: 390, height: 844 });
      expect(
        await webPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true);
      await webPage.screenshot({
        path: join(evidence, 'device-account-changed-mobile.png'),
        fullPage: true
      });
      await setCookie(cookie);
      await webPage.getByRole('button', { name: '核验设备' }).click();
      await webPage.getByRole('button', { name: '确认授权此设备' }).click();
      await webPage.getByRole('heading', { name: '授权已完成' }).waitFor();
      await desktop.bringToFront();
      await dialog.waitFor({ state: 'hidden' });
      await desktop.getByRole('button', { name: '查看隔离验收企业授权资源' }).waitFor();
      expect((await useWeb()).statusCode).toBeGreaterThanOrEqual(400);
      expect(errors).toEqual([]);
    } catch (error) {
      for (const [index, page] of browser
        .contexts()
        .flatMap((context) => context.pages())
        .entries())
        await page.screenshot({
          path: join(evidence, `phase2-failure-${index}.png`),
          fullPage: true
        });
      throw error;
    } finally {
      await browser.close();
    }
  },
  90000
);
