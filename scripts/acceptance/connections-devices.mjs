// Real HTTP + browser acceptance against the current built workspace. No shared DB/config.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { newEntityId, isEntityId } from '@keeco/ids';
import {
  pairingConsumedSchema,
  deviceCredentialRotatedSchema,
  connectionsListSchema
} from '@keeco/contracts';
import { Resolver } from 'node:dns/promises';
import { createHttpRequestConnector } from '@keeco/connections';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const directory = await mkdtemp(join(tmpdir(), 'keeco-connections-app-'));
const artifacts = resolve('.local/connections-acceptance');
await mkdir(artifacts, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const key = randomBytes(32);
const hostKey = {
  id: 'isolated-acceptance-memory-vault',
  state: async () => 'available',
  current: async () => ({
    keyId: createHash('sha256').update(key).digest('hex').slice(0, 16),
    key: new Uint8Array(key)
  }),
  historical: async () => null,
  close: async () => {}
};
const config = configSchema.parse({
  server: { host: '127.0.0.1', port },
  identity: {
    mode: 'local-default',
    localOrigin: origin,
    cookieName: `acceptance_connections_${randomBytes(8).toString('hex')}`
  },
  personal: { dataRoot: join(directory, 'data') },
  artifacts: { directory: join(directory, 'attachments') },
  logging: { level: 'error' }
});
const report = { origin, isolated: true, checks: [], pageErrors: [], failures: [], cleaned: false };
let runtime, browser, page;
const check = (name) => {
  report.checks.push(name);
  console.log(`PASS ${name}`);
};
const start = async () => {
  runtime = await startPersonalLocal(config, { hostKey, staticRoot: resolve('dist/client') });
};
try {
  await start();
  check('current_workspace_personal_local_boot');
  const boot = await fetch(`${origin}/api/v1/auth/local-default`, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': runtime.issueLocalBootstrapProof()
    },
    body: '{}'
  });
  assert.equal(boot.status, 200, await boot.text());
  check('http_local_default_bootstrap');
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().startsWith(origin))
      report.failures.push({ url: new URL(response.url()).pathname, status: response.status() });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.getByText('我的', { exact: true }).click({ timeout: 15000 });
  await page.getByText('连接来源', { exact: true }).click();
  await page.getByRole('heading', { name: '连接来源', exact: true }).waitFor({ timeout: 15000 });
  await page.screenshot({ path: join(artifacts, 'connections-initial.png'), fullPage: true });
  check('browser_automatic_local_account_and_connections_page');
  page.setDefaultTimeout(12000);
  const section = page.getByRole('region', { name: '连接来源', exact: true });
  const request = async (path, data, cookie) => {
    const response =
      cookie === undefined
        ? await page.request.fetch(`${origin}${path}`, {
            method: data === undefined ? 'GET' : 'POST',
            ...(data === undefined ? {} : { data }),
            headers: { origin }
          })
        : await fetch(`${origin}${path}`, {
            method: data === undefined ? 'GET' : 'POST',
            headers: { origin, cookie, 'content-type': 'application/json' },
            ...(data === undefined ? {} : { body: JSON.stringify(data) })
          });
    const status = typeof response.status === 'function' ? response.status() : response.status;
    const body = status === 204 ? null : await response.json();
    return { status, body };
  };
  const list = async () => {
    const response = await request('/api/v1/connections');
    assert.equal(response.status, 200);
    return connectionsListSchema.parse(response.body).connections;
  };
  const refreshed = async () => {
    const response = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/connections') && r.request().method() === 'GET'
    );
    await section.getByRole('button', { name: '刷新', exact: true }).click();
    assert.equal((await response).status(), 200);
  };
  const me = (await request('/api/v1/me')).body;
  assert.ok(isEntityId(me.accountId));
  const catalog = await request('/api/v1/connectors');
  assert.equal(catalog.status, 200);
  assert.deepEqual(catalog.body.connectors.map((c) => [c.connectorId, c.kind]).sort(), [
    ['devices', 'device'],
    ['http-request', 'service']
  ]);
  check('one_registry_advertises_devices_and_service_connectors');

  await section.getByRole('button', { name: '配对新设备', exact: true }).click();
  const code = await section.locator('.connection-pairing-code').innerText();
  const deviceKey = randomBytes(32).toString('base64url');
  const consumedResponse = await request(
    '/api/v1/connectors/devices/pairing/consume',
    {
      code,
      deviceKey,
      metadata: { ip: null, userAgent: 'KeeCo Acceptance Desktop' },
      endpointHint: 'https://device.example.test/edge'
    },
    ''
  );
  assert.equal(consumedResponse.status, 200);
  const paired = pairingConsumedSchema.parse(consumedResponse.body);
  assert.equal(paired.accountId, me.accountId);
  assert.ok(isEntityId(paired.deviceId));
  const replay = await request(
    '/api/v1/connectors/devices/pairing/consume',
    {
      code,
      deviceKey: randomBytes(32).toString('base64url'),
      metadata: { ip: null, userAgent: 'replay' }
    },
    ''
  );
  assert.equal(replay.status, 403);
  await refreshed();
  await section.getByText('桌面「KeeCo Acceptance Desktop」', { exact: true }).waitFor();
  assert.ok((await list()).some((c) => c.kind === 'device' && c.connectionId === paired.deviceId));
  check('browser_invitation_real_pairing_same_account_list_and_replay_refusal');

  // A trusted second host presents its key through the real local session entry.
  // No renderer manufactures device credentials or entity IDs.
  const second = await fetch(`${origin}/api/v1/auth/local-default`, {
    method: 'POST',
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': runtime.issueLocalBootstrapProof(),
      'user-agent': 'KeeCo Acceptance Desktop',
      cookie: `${config.identity.cookieName}_device=${deviceKey}`
    }
  });
  assert.equal(second.status, 200);
  const secondCookie = second.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${config.identity.cookieName}=`))
    .split(';')[0];
  assert.equal((await second.json()).accountId, me.accountId);
  const leaseId = newEntityId();
  assert.deepEqual(
    (await request('/api/v1/connectors/devices/lease', { connectionId: leaseId }, secondCookie))
      .body,
    { leased: true }
  );
  assert.deepEqual(
    (await request('/api/v1/connectors/devices/lease', { connectionId: leaseId })).body,
    { leased: false }
  );
  assert.equal(
    (await request('/api/v1/connectors/devices/release', { connectionId: leaseId }, '')).status,
    401
  );
  await request('/api/v1/connectors/devices/release', { connectionId: leaseId });
  assert.equal((await list()).find((c) => c.connectionId === paired.deviceId).status, 'active');
  const rotatedKey = randomBytes(32).toString('base64url');
  const rotated = await request(
    '/api/v1/connectors/devices/credentials/rotate',
    { nextDeviceKey: rotatedKey },
    secondCookie
  );
  assert.equal(rotated.status, 200);
  assert.equal(deviceCredentialRotatedSchema.parse(rotated.body).generation, 2);
  assert.equal(
    (await request('/api/v1/connectors/devices/credentials/status', { deviceKey }, '')).body,
    null
  );
  assert.equal(
    (await request('/api/v1/connectors/devices/credentials/status', { deviceKey: rotatedKey }, ''))
      .body.state,
    'eligible'
  );
  assert.equal(
    (await request('/api/v1/connectors/devices/release', { connectionId: leaseId }, secondCookie))
      .status,
    204
  );
  assert.equal((await list()).find((c) => c.connectionId === paired.deviceId).status, 'pending');
  check('device_lease_rotation_release_and_cross_device_ownership_checks');

  await section.getByRole('button', { name: '配对新设备', exact: true }).click();
  const unusedCode = await section.locator('.connection-pairing-code').innerText();
  await section.getByRole('button', { name: '撤销邀请', exact: true }).click();
  await section.locator('.connection-pairing-code').waitFor({ state: 'detached' });
  assert.equal(
    (
      await request(
        '/api/v1/connectors/devices/pairing/consume',
        {
          code: unusedCode,
          deviceKey: randomBytes(32).toString('base64url'),
          metadata: { ip: null, userAgent: 'revoked' }
        },
        ''
      )
    ).status,
    403
  );
  check('browser_revokes_unused_pairing_invitation');

  await section.getByRole('button', { name: '连接服务', exact: true }).click();
  await page.getByLabel('账号名称', { exact: true }).fill('连接器联调服务');
  await page.getByLabel('服务地址', { exact: true }).fill('https://example.com');
  const serviceSecret = randomBytes(32).toString('base64url');
  await page.getByLabel('访问令牌', { exact: true }).fill(serviceSecret);
  await page.getByRole('button', { name: '连接账号', exact: true }).click();
  await section.getByText('外部服务「连接器联调服务」', { exact: true }).waitFor();
  await page.getByRole('dialog', { name: '连接服务', exact: true }).waitFor({ state: 'hidden' });
  const connection = (await list()).find((c) => c.accountLabel === '连接器联调服务');
  assert.equal(connection.kind, 'service');
  assert.ok(isEntityId(connection.connectionId));
  assert.equal(JSON.stringify(await list()).includes(serviceSecret), false);
  const db = runtime.runtime.context.sqliteDatabase;
  const sealed = await db.query('SELECT sealed_payload FROM credential_records');
  assert.ok(sealed.rows.length > 0);
  assert.equal(JSON.stringify(sealed.rows).includes(serviceSecret), false);
  assert.equal(JSON.stringify(await page.context().storageState()).includes(serviceSecret), false);
  check('browser_connects_service_and_both_kinds_share_list_credentials_encrypted');
  const binding = {
    connectorId: 'http-request',
    connectionId: connection.connectionId,
    operations: ['get']
  };
  const service = () => runtime.runtime.context.connections.service;
  await assert.rejects(service().invoke(me.tenantId, me.id, binding, 'post', {}), {
    code: 'connector_scope_insufficient'
  });
  await assert.rejects(
    service().invoke(me.tenantId, me.id, binding, 'get', { url: 'https://other.example/' }),
    { code: 'http_request_audience_mismatch' }
  );
  try {
    const actual = await service().invoke(me.tenantId, me.id, binding, 'get', {
      url: 'https://example.com/'
    });
    assert.equal(actual.status, 200);
    assert.ok(actual.text.includes('Example Domain'));
    check('real_https_service_call');
  } catch (error) {
    if (error.code !== 'http_request_blocked_host') throw error;
    report.systemDnsLimit =
      'System resolver returns a non-public fake IP for example.com; default adapter correctly refuses. The following real TLS call uses the existing host DNS injection with a public resolver and the same SSRF guard.';
    check('production_ssrf_guard_refuses_non_public_system_dns');
    const resolver = new Resolver({ timeout: 3000, tries: 1 });
    resolver.setServers(['1.1.1.1']);
    const dispose = runtime.runtime.context.connections.register({
      ...createHttpRequestConnector({
        resolveAddresses: async (hostname) =>
          (await resolver.resolve4(hostname)).map((address) => ({ address }))
      }),
      id: 'acceptance-public-dns'
    });
    try {
      const wire = await request('/api/v1/connections', {
        connectorId: 'acceptance-public-dns',
        account: {
          accountLabel: '公网 DNS 联调',
          audience: 'https://example.com',
          accessToken: randomBytes(32).toString('base64url'),
          operations: ['get']
        }
      });
      assert.equal(wire.status, 201);
      const netBinding = {
        connectionId: wire.body.connection.connectionId,
        connectorId: 'acceptance-public-dns',
        operations: ['get']
      };
      const response = await service().invoke(me.tenantId, me.id, netBinding, 'get', {
        url: 'https://example.com/'
      });
      assert.equal(response.status, 200);
      assert.ok(response.text.includes('Example Domain'));
      await request(`/api/v1/connections/${netBinding.connectionId}/disconnect`, {});
      check('registered_https_adapter_real_tls_call_with_public_dns_host_resolver');
    } finally {
      dispose();
    }
  }
  check('service_operation_and_audience_boundaries');
  await page.screenshot({ path: join(artifacts, 'connections-unified.png'), fullPage: true });

  await runtime.close();
  await start();
  const recovered = await list();
  assert.equal(recovered.find((c) => c.connectionId === connection.connectionId).status, 'active');
  assert.equal(
    recovered.find((c) => c.connectionId === paired.deviceId).device.credentialGeneration,
    2
  );
  assert.equal((await request('/api/v1/me')).body.accountId, me.accountId);
  await refreshed();
  await section.getByText('外部服务「连接器联调服务」', { exact: true }).waitFor();
  check('real_application_restart_preserves_account_connection_device_and_ciphertext');

  // This bearer-token adapter truthfully cannot refresh an out-of-band token.
  assert.equal(
    (await request(`/api/v1/connections/${connection.connectionId}/refresh`, {})).body.connection
      .status,
    'expired'
  );
  await refreshed();
  const row = section.getByRole('listitem', { name: '外部服务 连接器联调服务' });
  await row.getByText('已过期', { exact: true }).waitFor();
  await row.getByRole('button', { name: '断开 连接器联调服务', exact: true }).click();
  await page.getByRole('button', { name: '确认', exact: true }).click();
  await row.getByText('已撤销', { exact: true }).waitFor();
  assert.equal(
    (await list()).find((c) => c.connectionId === connection.connectionId).status,
    'revoked'
  );
  await assert.rejects(
    service().invoke(me.tenantId, me.id, binding, 'get', { url: 'https://example.com/' }),
    { code: 'connector_revoked' }
  );
  assert.ok((await list()).some((c) => c.connectionId === paired.deviceId));
  await page.screenshot({ path: join(artifacts, 'connections-disconnected.png'), fullPage: true });
  check('expired_state_browser_disconnect_and_revocation_blocks_calls_without_affecting_devices');
  assert.deepEqual(report.pageErrors, []);
  const scopeFailures = report.failures.filter((f) =>
    /\/api\/v1\/(connections|connectors)(\/|$)/.test(f.url)
  );
  assert.deepEqual(scopeFailures, []);
  check('connections_browser_has_no_failed_requests_or_uncaught_errors');
} catch (error) {
  report.error = error.stack;
  if (page) {
    await page
      .screenshot({
        path: join(artifacts, 'failure.png'),
        fullPage: true,
        mask: [page.locator('.connection-pairing-code'), page.locator('input[type=password]')]
      })
      .catch(() => {});
  }
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await runtime?.close();
  await rm(directory, { recursive: true, force: true });
  key.fill(0);
  report.cleaned = true;
  await writeFile(join(artifacts, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
