import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:net';
import Fastify from 'fastify';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
const buildRoot = resolve(process.argv[3] ?? '.');
const { startPersonalLocal } = await import(
  pathToFileURL(join(buildRoot, 'apps/api/dist/local-entry.js')).href
);

if (!process.argv[2]) throw new Error('An explicit evidence directory is required');
const evidence = resolve(process.argv[2]);
const root = await mkdtemp(join(tmpdir(), 'claim-ui-'));
const cloud = Fastify();
const accountId = newEntityId();
const tenantId = newEntityId();
const materialId = newEntityId();
const token = randomBytes(32).toString('base64url');
const key = randomBytes(32);
let enrolledKey;
let host, browser;
const report = { checks: [], pageErrors: [], cleaned: false };
await mkdir(evidence, { recursive: true });
try {
  cloud.post('/api/v1/connectors/devices/pairing/consume', async (request) => {
    enrolledKey = request.body.deviceKey;
    return { deviceId: newEntityId(), accountId, tenantId, generation: 1, expiresAt: null };
  });
  cloud.post('/api/v1/account-claims/materials/:materialId/consume', async (request) => {
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers.authorization, `Bearer ${enrolledKey}`);
    assert.equal(request.body.token, token);
    return {
      kind: 'replayed',
      material: {
        materialId,
        accountId,
        tenantId,
        attestation: 'isolated-owner',
        issuedAt: new Date(Date.now() - 1000).toISOString(),
        expiresAt: new Date(Date.now() + 600000).toISOString()
      }
    };
  });
  const cloudOrigin = await cloud.listen({ host: '127.0.0.1', port: 0 });
  const allocator = createServer();
  await new Promise((done) => allocator.listen(0, '127.0.0.1', done));
  const port = allocator.address().port;
  await new Promise((done) => allocator.close(done));
  const origin = `http://127.0.0.1:${port}`;
  host = await startPersonalLocal(
    configSchema.parse({
      server: { host: '127.0.0.1', port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'isolated_claim_browser'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    }),
    {
      staticRoot: join(buildRoot, 'dist/client'),
      hostKey: {
        id: 'isolated-browser',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const bootstrap = await page.request.post(`${origin}/api/v1/auth/local-default`, {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(bootstrap.status(), 200, await bootstrap.text());
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '先看看工作台' }).click();
  await page.getByText('我的', { exact: true }).click();
  await page.getByText('连接来源', { exact: true }).click();
  await page.getByRole('heading', { name: '连接来源', exact: true }).waitFor();
  const enrolled = await page.request.post(`${origin}/api/v1/connectors/devices/enrollments`, {
    headers: { origin },
    data: { targetScope: `cloud:${tenantId}`, targetBaseUrl: cloudOrigin, code: 'isolated' }
  });
  assert.equal(enrolled.status(), 200, await enrolled.text());
  await page.getByRole('button', { name: '账号认领', exact: true }).click();
  await page.getByLabel('已登记云端范围').fill(`cloud:${tenantId}`);
  assert.equal(await page.getByRole('button', { name: '生成当前云端账号的认领材料' }).count(), 0);
  await page
    .getByLabel('云端认领材料', { exact: true })
    .fill(JSON.stringify({ materialId, token }));
  await page.getByRole('button', { name: '核验并预览' }).click();
  await page.getByRole('button', { name: '确认保留此云端账号' }).waitFor();
  report.checks.push('local-capability-gating', 'registered-material-preview');
  // Do not persist screenshots containing the one-time material.
  await page.getByRole('button', { name: '确认保留此云端账号' }).click();
  await page.getByText('认领已完成，请刷新页面', { exact: true }).waitFor();
  for (const [name, width, height] of [
    ['desktop', 1440, 1000],
    ['mobile', 390, 844]
  ]) {
    await page.setViewportSize({ width, height });
    assert.equal(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth
      ),
      true
    );
    await page.screenshot({ path: join(evidence, `claim-${name}.png`), fullPage: true });
  }
  const authenticated = page.waitForResponse(
    (response) => response.url() === `${origin}/api/center/v1/me` && response.status() === 200
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await authenticated;
  const me = await page.request.get(`${origin}/api/v1/me`);
  assert.equal(me.status(), 200);
  assert.equal((await me.json()).accountId, accountId);
  const claim = await page.request.get(`${origin}/api/v1/connections/identity-claim`);
  assert.equal(claim.status(), 200);
  assert.equal((await claim.json()).state, 'claimed');
  assert.deepEqual(report.pageErrors, []);
  report.checks.push(
    'explicit-confirmation',
    'responsive-completion',
    'reload-same-account',
    'claimed-view'
  );
} finally {
  await browser?.close();
  await host?.close();
  await cloud.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
}
console.log(JSON.stringify(report));
