/** Isolated local UI acceptance. Enterprise grants are explicit visual fixtures,
 * not proof of remote authorization, provider calls or billing settlement. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-profile-resources-'));
const evidence = resolve('.local/profile-resources-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const key = randomBytes(32);
const report = {
  isolated: true,
  enterpriseVisualFixtures: true,
  checks: [],
  screenshots: [],
  passed: false,
  cleaned: false
};
let host, browser;
try {
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `profile_${randomBytes(6).toString('hex')}`
      },
      personal: { dataRoot: join(root, 'owner') },
      artifacts: { directory: join(root, 'attachments') },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      hostKey: {
        id: 'profile-test',
        state: async () => 'available',
        current: async () => ({ keyId: 'profile-test', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 949 } });
  const auth = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    headers: { origin, 'x-keeco-local-bootstrap': '1' },
    data: {}
  });
  assert.equal(auth.status(), 200);
  const me = await context.request.get(`${origin}/api/v1/me`);
  assert.equal(me.status(), 200);
  const account = await me.json();
  const connectionId = newEntityId(),
    deviceId = newEntityId();
  const enterprises = [
    { id: newEntityId(), name: '产品协作团队' },
    { id: newEntityId(), name: '研究中心' }
  ];
  let state = 'ready';
  await context.route('**/api/v1/account/connection', (route) =>
    route.fulfill({
      json: {
        mode: 'local',
        connections:
          state === 'empty'
            ? []
            : [
                {
                  id: connectionId,
                  accountId: account.accountId,
                  deviceId,
                  baseUrl: 'https://enterprise.example.test/',
                  state: 'connected',
                  availability: state === 'offline' ? 'unavailable' : 'available',
                  enterprises
                }
              ]
      }
    })
  );
  await context.route('**/api/v1/account/resources/catalog', (route) =>
    state === 'error'
      ? route.fulfill({ status: 503, json: { error: { message: 'isolated visual failure' } } })
      : route.fulfill({
          json: {
            models: enterprises.flatMap((enterprise, index) =>
              Array.from({ length: index ? 1 : 8 }, (_, n) => ({
                id: newEntityId(),
                name: index ? '研究专用模型' : `协作模型 ${n + 1}`,
                providerName: '企业模型服务',
                description: n === 0 ? '用于日常问答、资料整理和代码协作。' : undefined,
                source: { ...enterprise, kind: 'organization' }
              }))
            ),
            agents: [
              {
                id: newEntityId(),
                name: '协作助手',
                description: '整理项目资料和任务结果',
                source: { ...enterprises[0], kind: 'organization' }
              }
            ]
          }
        })
  );
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/profile`, { waitUntil: 'networkidle' });
  const onboarding = page.getByRole('button', { name: /先看看工作台/ });
  if (await onboarding.isVisible()) await onboarding.click();
  await page.getByText('协作模型 1', { exact: true }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(
    await page
      .getByRole('link', { name: /在企业服务查看产品协作团队的 Token/ })
      .getAttribute('href'),
    'https://enterprise.example.test/profile/token'
  );
  assert.equal(
    await page.getByRole('link', { name: /在企业服务查看产品协作团队的费用/ }).getAttribute('href'),
    'https://enterprise.example.test/profile/billing'
  );
  for (const label of ['任务委托', '退出与迁移'])
    assert.equal(await page.getByRole('link', { name: label, exact: true }).count(), 0);
  assert.equal(
    await page.getByRole('link', { name: '下载应用', exact: true }).getAttribute('href'),
    '/profile/downloads'
  );
  assert.equal(
    await page
      .locator(
        '.management-shell-nav a[href="/profile/token"], .management-shell-nav a[href="/profile/billing"]'
      )
      .count(),
    0
  );
  report.checks.push('inline_resources_and_service_links_no_retired_menu');
  await page.getByRole('button', { name: '研究中心', exact: true }).click();
  await page.getByText('研究专用模型', { exact: true }).waitFor();
  assert.equal(await page.getByText('协作模型 1', { exact: true }).count(), 0);
  await page.getByRole('button', { name: '产品协作团队', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索产品协作团队授权资源' }).fill('协作模型 8');
  assert.equal(await page.getByText('协作模型 1', { exact: true }).count(), 0);
  await page.getByText('协作模型 8', { exact: true }).waitFor();
  await page.getByRole('textbox', { name: '搜索产品协作团队授权资源' }).fill('');
  report.checks.push('enterprise_filter_and_resource_search');
  for (const width of [1512, 900, 390]) {
    await page.setViewportSize({ width, height: 949 });
    const path = join(evidence, `resources-${width}.png`);
    await page.screenshot({ path, fullPage: true, animations: 'disabled' });
    report.screenshots.push(path);
    const bounds = await page.locator('.connected-enterprise-directory').evaluate((el) => ({
      left: el.getBoundingClientRect().left,
      right: el.getBoundingClientRect().right,
      width: globalThis.innerWidth,
      overflow: el.scrollWidth > el.clientWidth + 1
    }));
    assert.ok(
      bounds.left >= 0 && bounds.right <= bounds.width && !bounds.overflow,
      JSON.stringify(bounds)
    );
  }
  report.checks.push('desktop_tablet_and_mobile_no_directory_overflow');
  await page.setViewportSize({ width: 1512, height: 949 });
  await page.evaluate(() => globalThis.localStorage.setItem('tlaic.app.themeMode', 'dark'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByText('协作模型 1', { exact: true }).waitFor();
  const darkPreview = join(evidence, 'resources-dark.png');
  await page.screenshot({ path: darkPreview, fullPage: true });
  report.screenshots.push(darkPreview);
  for (const failure of ['error', 'offline', 'empty']) {
    state = failure;
    await page.reload({ waitUntil: 'networkidle' });
    if (failure === 'empty')
      await page.getByRole('button', { name: '连接统一账号', exact: true }).waitFor();
    else
      await page
        .getByText(
          failure === 'error' ? '授权资源暂时无法读取' : '连接恢复后才能核验和使用企业资源',
          { exact: true }
        )
        .waitFor();
    assert.equal(await page.getByText('协作模型 1', { exact: true }).count(), 0);
    await page.screenshot({ path: join(evidence, `${failure}.png`), fullPage: true });
  }
  report.checks.push('failed_offline_and_no_connection_states');
  for (const route of ['delegations', 'exit', 'downloads', 'token', 'billing']) {
    await page.goto(`${origin}/profile/${route}`, { waitUntil: 'networkidle' });
    assert.equal(new URL(page.url()).pathname, '/profile');
  }
  report.checks.push('retired_routes_redirect');
  assert.deepEqual(errors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error.stack ?? error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
