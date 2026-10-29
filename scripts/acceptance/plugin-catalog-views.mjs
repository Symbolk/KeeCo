// UI and real persistence only; no model calls or model substitutes.
/* global document, innerWidth */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { isUserFacingPlugin } from '../../src/client/shared/pluginMarket/pluginCapabilities.ts';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const evidence = resolve(process.argv[2] ?? '.local/plugin-catalog-views');
await mkdir(evidence, { recursive: true });
// Keep shutdown supervision outside the host event loop: a synchronous disposer
// must not prevent removal of this run's isolated database and attachments.
if (!process.env.KEECO_PLUGIN_CATALOG_UI_CHILD) {
  const child = fork(fileURLToPath(import.meta.url), process.argv.slice(2), {
    env: { ...process.env, KEECO_PLUGIN_CATALOG_UI_CHILD: '1' },
    stdio: ['inherit', 'inherit', 'inherit', 'ipc']
  });
  let finished, teardownTimer;
  child.on('message', (message) => {
    finished = message;
    teardownTimer = setTimeout(() => child.kill('SIGTERM'), 10000);
  });
  const outcome = await new Promise((done) =>
    child.once('exit', (code, signal) => done({ code, signal }))
  );
  clearTimeout(teardownTimer);
  if (!finished) throw new Error('UI acceptance exited before reporting its result');
  await rm(finished.root, { recursive: true, force: true });
  finished.report.cleaned = true;
  if (outcome.signal) finished.report.shutdownForced = outcome.signal;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(finished.report, null, 2));
  console.log(JSON.stringify(finished.report));
  process.exit(finished.report.passed ? 0 : 1);
}
const root = await mkdtemp(join(tmpdir(), 'keeco-plugin-catalog-views-'));
let host, browser, page;
const report = { passed: false, cleaned: false, modelCalls: false, checks: [], pageErrors: [] };
try {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`,
    key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `plugin_catalog_ui_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'plugin-catalog-views',
        state: async () => 'available',
        current: async () => ({ keyId: 'plugin-catalog-views', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const boot = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: { origin, 'x-keeco-local-bootstrap': '1' },
    data: {}
  });
  assert.equal(boot.status(), 200);
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert(
      [200, 201].includes(response.status()),
      `${path}: ${response.status()} ${await response.text()}`
    );
    return response.json();
  };
  const documents = [];
  let cursor = '';
  do {
    const batch = await api(
      '/api/v1/plugin-market/catalog' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')
    );
    documents.push(...batch.items);
    cursor = batch.nextCursor ?? '';
  } while (cursor);
  const visible = documents.filter(isUserFacingPlugin);
  const installed = visible.filter((item) =>
    [
      'installed',
      'installed_disabled',
      'installed_enabled',
      'active',
      'activating',
      'releasing',
      'failed',
      'disabled',
      'inactive',
      'bound'
    ].includes(item.context.installation)
  );
  assert(installed.length > 0, 'actual isolated host contains installed user-facing plugins');
  report.catalogCount = visible.length;
  report.installedCount = installed.length;
  page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/market/plugins');
  const rows = page.locator('.lk-list .catalog-item__title');
  const search = page.getByRole('searchbox', { name: '搜索插件', exact: true });
  await search.waitFor();
  await page.waitForFunction(
    (count) => document.querySelectorAll('.lk-list .catalog-item__title').length === count,
    installed.length
  );
  assert.equal(
    await page.getByRole('tab', { name: '已安装', exact: true }).getAttribute('aria-selected'),
    'true'
  );
  assert.equal(await page.getByRole('tab').count(), 2);
  await page.screenshot({ path: join(evidence, 'installed-desktop.png'), animations: 'disabled' });
  const name = await rows.first().innerText();
  await search.fill(name);
  await page.waitForURL((url) => url.searchParams.get('keyword') === name);
  await page.getByRole('tab', { name: '浏览', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL((url) => url.searchParams.get('view') === 'catalog');
  await page.getByRole('tab', { name: '已安装', exact: true }).click();
  await page.waitForFunction(
    (value) => document.querySelector('input[aria-label="搜索插件"]')?.value === value,
    name
  );
  await page.reload();
  await page.waitForFunction(
    (value) => document.querySelector('input[aria-label="搜索插件"]')?.value === value,
    name
  );
  await rows.first().click();
  await page.waitForURL('**/market/plugin?*');
  await page.goBack();
  await page.waitForFunction(
    (value) => document.querySelector('input[aria-label="搜索插件"]')?.value === value,
    name
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    await page.screenshot({
      path: join(evidence, 'installed-' + width + '.png'),
      animations: 'disabled'
    });
  }
  await search.fill('不存在的插件目录查询');
  await page.getByText('暂无匹配的已安装插件', { exact: true }).waitFor();
  assert.equal(await page.getByText('企业目录还没有上架产品。', { exact: true }).count(), 0);
  await search.fill(name);
  await rows.first().waitFor();
  report.checks.push(
    'actual installation authority, default installed view, keyboard browse, search/detail/reload continuity and 390/320px'
  );
  const catalogRoute = (url) => url.pathname === '/api/v1/plugin-market/catalog';
  report.faults = 0;
  report.offersFallbackRequests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/plugin-market/offers')
      report.offersFallbackRequests++;
  });
  await context.route(catalogRoute, (route) => {
    report.faults++;
    return route.fulfill({
      status: 503,
      json: { error: { code: 'UNAVAILABLE', message: 'isolated catalog read failure' } }
    });
  });
  await page.reload();
  await page.getByText('目录加载失败', { exact: true }).waitFor();
  assert.equal(report.offersFallbackRequests, 0);
  assert.equal(await page.getByText('暂无匹配的已安装插件', { exact: true }).count(), 0);
  await context.unroute(catalogRoute);
  await page.getByRole('button', { name: '重新加载', exact: true }).click();
  await rows.first().waitFor();
  report.checks.push(
    'catalog failure stays an error without offers fallback or false empty installation result; real retry recovers'
  );
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.failureUrl = page?.url();
  report.error = error.stack ?? String(error);
  console.error(report.error);
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  process.send?.({ root, report });
  host?.app.server.closeAllConnections();
  await host?.close();
}
