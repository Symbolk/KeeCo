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
      admissionRuns: true,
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
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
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
    await page
      .getByRole('navigation', { name: '设置分类' })
      .getByRole('link', { name: '下载应用', exact: true })
      .count(),
    0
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
  await page.getByRole('button', { name: '个人中心', exact: true }).click();
  const mine = page.getByRole('dialog', { name: '个人中心' });
  await mine.waitFor();
  await page.waitForFunction(() => {
    const panel = globalThis.document.querySelector('#workspace-mobile-account-sheet');
    if (!panel) return false;
    const box = panel.getBoundingClientRect();
    return box.width > 0 && box.left >= 0 && box.right <= globalThis.innerWidth + 1;
  });
  assert.equal(await mine.locator('h1,h2,h3,small').count(), 0);
  assert.equal(
    await mine.getByRole('link', { name: '服务连接', exact: true }).getAttribute('href'),
    '/profile/connections'
  );
  const minePreview = join(evidence, 'my-mobile.png');
  await page.screenshot({ path: minePreview, fullPage: true, animations: 'disabled' });
  report.screenshots.push(minePreview);
  await mine.getByRole('link', { name: '设置', exact: true }).click();
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
  assert.equal(await page.getByText('调整界面显示与日常使用偏好。', { exact: true }).count(), 0);
  const settingsPreview = join(evidence, 'settings-mobile.png');
  await page.screenshot({ path: settingsPreview, fullPage: true, animations: 'disabled' });
  report.screenshots.push(settingsPreview);
  await page.goto(`${origin}/profile`, { waitUntil: 'networkidle' });
  report.checks.push('mobile_my_direct_routes_and_concise_settings');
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
  // Downloads was restored as a real page; only retired routes redirect.
  for (const route of ['delegations', 'exit', 'token', 'billing']) {
    await page.goto(`${origin}/profile/${route}`, { waitUntil: 'networkidle' });
    assert.equal(new URL(page.url()).pathname, '/profile');
  }
  report.checks.push('retired_routes_redirect');
  assert.deepEqual(errors, []);
  // Exercise the real local endpoints too: a rendered page alone does not
  // catch failed module requests or background API errors.
  await page.close();
  await context.unrouteAll();
  const smoke = await context.newPage();
  const runtimeErrors = [];
  smoke.on('pageerror', (error) => runtimeErrors.push(error.message));
  smoke.on('console', (message) => {
    if (message.type() === 'error') runtimeErrors.push(message.text());
  });
  smoke.on('response', (response) => {
    if (response.status() >= 400)
      runtimeErrors.push(`${response.status()} ${new URL(response.url()).pathname}`);
  });
  for (const width of [390, 1512]) {
    await smoke.setViewportSize({ width, height: 949 });
    for (const route of [
      '/',
      '/profile',
      '/profile/devices',
      '/profile/connections',
      '/authorizations',
      '/settings',
      '/files'
    ]) {
      await smoke.goto(`${origin}${route}`, { waitUntil: 'networkidle' });
      assert.equal(await smoke.locator('vite-error-overlay').count(), 0);
      if (route === '/authorizations') {
        await smoke.locator('.cap-row-name').first().click();
        await smoke.getByRole('dialog').waitFor();
        await smoke
          .getByRole('dialog')
          .getByRole('button', { name: /^(Close|关闭)$/ })
          .click();
        await smoke.getByRole('dialog').waitFor({ state: 'hidden' });
        await smoke
          .locator('.cap-bulk-control [role="switch"][aria-checked="false"]:not([disabled])')
          .first()
          .click();
        const batchDialog = smoke.getByRole('dialog', { name: '确认批量授权' });
        await batchDialog.waitFor();
        await batchDialog.getByRole('button', { name: '取消', exact: true }).click();
        await batchDialog.waitFor({ state: 'hidden' });
      }
    }
  }
  report.runtimeErrors = runtimeErrors;
  assert.deepEqual(runtimeErrors, []);
  report.checks.push('real_local_routes_without_console_or_http_errors');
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
