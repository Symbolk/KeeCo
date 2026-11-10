// Isolated persistence and real browser navigation; no model calls or substitutes.
/* global document, innerWidth */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-project-batch-'));
const evidence = resolve(process.argv[2] ?? '.local/project-session-batch-browser');
await mkdir(evidence, { recursive: true });
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  checks: [],
  pageErrors: []
};
let host, browser, page;
try {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${socket.address().port}`;
  await new Promise((done) => socket.close(done));
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port: Number(new URL(origin).port) },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'isolated_project_batch'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'error' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-mobile-recent',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-mobile-recent', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const boot = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(boot.status(), 200);
  const post = async (path, data, status = 201) => {
    const response = await context.request.post(origin + path, { headers: { origin }, data });
    assert.equal(response.status(), status, `${path}: ${await response.text()}`);
    return response.json();
  };
  const projects = [];
  for (let index = 0; index < 3; index++)
    projects.push(
      (
        await post(
          '/api/v1/projects',
          { name: `批量导航项目 ${index}`, description: '', commandKey: `batch-project-${index}` },
          200
        )
      ).project
    );
  for (let index = 0; index < 60; index++)
    await post('/api/v1/sessions', {
      title: `分页会话 ${index}`,
      commandKey: `batch-session-${index}`,
      projectId: projects[1].id
    });
  for (let index = 0; index < 7; index++)
    await post('/api/v1/sessions', {
      title: `另一项目会话 ${index}`,
      commandKey: `other-session-${index}`,
      projectId: projects[0].id
    });
  const batches = [];
  let legacyReads = 0;
  let blockPage = false;
  await context.route('**/api/v1/projects/session-pages', async (route) => {
    const body = route.request().postDataJSON();
    batches.push(body);
    if (blockPage && body.queries.some((query) => query.before))
      await route.fulfill({
        status: 503,
        json: { error: { code: 'temporarily_unavailable', message: '分页暂时无法读取' } }
      });
    else await route.continue();
  });
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  page.on('request', (request) => {
    if (/\/api\/v1\/projects\/[^/]+\/sessions$/.test(new URL(request.url()).pathname))
      legacyReads++;
  });
  await page.goto(origin);
  const skip = page.getByRole('button', { name: '先看看工作台', exact: true });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  const group = page
    .locator('.sess-project-tree-item')
    .filter({ has: page.getByRole('link', { name: '批量导航项目 1', exact: true }) })
    .first();
  await group.locator('.sess-history-entry').first().waitFor();
  const initialized = batches.filter((batch) => batch.queries.length === 3);
  assert.equal(initialized.length, 1, 'Visible project groups share one initial HTTP request');
  assert.equal(legacyReads, 0, 'Navigation no longer reads each project endpoint');
  assert.equal(await group.locator('.sess-history-entry').count(), 5);
  await page.screenshot({ path: join(evidence, 'desktop-initial.png') });
  for (let index = 0; index < 5; index++)
    await group.getByRole('button', { name: '显示更多会话', exact: true }).click();
  assert.equal(await group.locator('.sess-history-entry').count(), 50);
  assert.equal(batches.length, 1, 'Revealing already loaded rows needs no network request');
  blockPage = true;
  await group.getByRole('button', { name: '显示更多会话', exact: true }).press('Enter');
  await group.getByRole('button', { name: '重试', exact: true }).waitFor();
  assert.equal(
    await group.locator('.sess-history-entry').count(),
    50,
    'A failed later page retains the first page'
  );
  blockPage = false;
  await group.getByRole('button', { name: '重试', exact: true }).press('Enter');
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('.sess-project-tree-item')).some(
      (element) =>
        element.querySelector('.sess-project-tree-name')?.textContent === '批量导航项目 1' &&
        element.querySelectorAll('.sess-history-entry').length === 60
    )
  );
  assert.equal(await group.getByRole('button', { name: '显示更多会话', exact: true }).count(), 0);
  const attempted = batches.filter((batch) => batch.queries.some((query) => query.before));
  assert.equal(attempted.length, 2);
  assert.deepEqual(attempted[0], attempted[1], 'Retry continues the same authoritative cursor');
  report.checks.push(
    'three groups in one initial HTTP request; zero legacy per-project reads; 50+10 pagination; retry retains rows and cursor'
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '展开导航', exact: true }).waitFor();
  await page.getByRole('button', { name: '展开导航', exact: true }).click();
  const mobileProject = page.getByRole('link', { name: '批量导航项目 1', exact: true });
  await mobileProject.waitFor();
  assert.equal(await mobileProject.getAttribute('aria-expanded'), 'false');
  await mobileProject.press('Enter');
  assert.equal(await mobileProject.getAttribute('aria-expanded'), 'true');
  await group.locator('.sess-history-entry').first().waitFor();
  await page.waitForFunction(() => {
    const main = document.querySelector('.sess-root > .sess-main');
    return main && main.getBoundingClientRect().left >= Math.min(innerWidth * 0.82, 360) - 1;
  });
  await page.screenshot({ path: join(evidence, 'mobile-expanded.png') });
  assert.equal(legacyReads, 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  report.checks.push('390px shared navigation expands on demand with the same batch endpoint');
  report.batchRequests = batches.length;
  report.legacyRequests = legacyReads;
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.failure = String(error.stack ?? error);
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
