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
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const evidence = resolve(process.argv[2] ?? '.local/skill-catalog-views');
await mkdir(evidence, { recursive: true });
// Keep shutdown supervision outside the host event loop: a synchronous disposer
// must not prevent removal of this run's isolated database and attachments.
if (!process.env.KEECO_SKILL_CATALOG_UI_CHILD) {
  const child = fork(fileURLToPath(import.meta.url), process.argv.slice(2), {
    env: { ...process.env, KEECO_SKILL_CATALOG_UI_CHILD: '1' },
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
const root = await mkdtemp(join(tmpdir(), 'keeco-skill-catalog-views-'));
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
        cookieName: `skill_catalog_ui_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'skill-catalog-views',
        state: async () => 'available',
        current: async () => ({ keyId: 'skill-catalog-views', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const boot = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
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
  const native = await api('/api/self/v1/skill');
  const packages = await api('/api/v1/skill/standard-packages');
  const installed = await api('/api/v1/skills/hub/installed');
  report.nativeCount = native.data.length;
  report.packageCount = packages.data.length;
  report.acquisitionCount = installed.data.length;
  const first = native.data.find((skill) => skill.status === 'active');
  assert(first, 'isolated host provides an actual local skill');
  page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/market/skills');
  const search = page.getByRole('searchbox', { name: '搜索技能', exact: true });
  await search.waitFor();
  await page.getByRole('link', { name: '查看' + first.name, exact: true }).waitFor();
  assert.equal(
    await page.getByRole('tab', { name: '已安装', exact: true }).getAttribute('aria-selected'),
    'true'
  );
  assert.equal(await page.getByRole('tab').count(), 2);
  assert.equal(await page.getByText('暂无已安装技能', { exact: true }).count(), 0);
  await page.screenshot({ path: join(evidence, 'installed-desktop.png'), animations: 'disabled' });
  await search.fill(first.name);
  await page.getByRole('tab', { name: '浏览', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByPlaceholder('搜索远程技能').waitFor();
  await page.getByRole('tab', { name: '已安装', exact: true }).click();
  await page.waitForFunction(
    (value) => document.querySelector('input[aria-label="搜索技能"]')?.value === value,
    first.name
  );
  assert.equal(new URL(page.url()).searchParams.get('keyword'), first.name);
  await page.reload();
  await search.waitFor();
  await page.waitForFunction(
    (value) => document.querySelector('input[aria-label="搜索技能"]')?.value === value,
    first.name
  );
  assert.equal(new URL(page.url()).searchParams.get('keyword'), first.name);
  const local = page.getByRole('link', { name: '查看' + first.name, exact: true });
  await local.waitFor();
  await local.click();
  await page.waitForURL('**/market/skill?*');
  await page.goBack();
  await search.waitFor();
  await page.waitForFunction(
    (value) => document.querySelector('input[aria-label="搜索技能"]')?.value === value,
    first.name
  );
  assert.equal(new URL(page.url()).searchParams.get('keyword'), first.name);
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
  report.checks.push(
    'actual local skills in default installed view; two views, keyboard browse, search survives switching, reload and detail return; 390/320px'
  );
  const installedRoute = (url) => url.pathname === '/api/v1/skills/hub/installed';
  report.installedReadFaults = 0;
  await context.route(installedRoute, (route) => {
    report.installedReadFaults++;
    return route.fulfill({
      status: 503,
      json: { error: { code: 'UNAVAILABLE', message: 'isolated installed-skill read failure' } }
    });
  });
  await page.reload();
  await page.getByText('服务暂不可用，请稍后重试。', { exact: true }).waitFor();
  await local.waitFor();
  assert.equal(await page.getByText('暂无已安装技能', { exact: true }).count(), 0);
  await context.unroute(installedRoute);
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await page.getByText('服务暂不可用，请稍后重试。', { exact: true }).waitFor({ state: 'hidden' });
  await local.waitFor();
  report.checks.push(
    'source installation read failure preserves local skills and is recoverable; no skill execution or model calls'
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
