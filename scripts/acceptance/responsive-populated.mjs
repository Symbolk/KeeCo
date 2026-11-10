// Populated layout acceptance against disposable TEST data and the current Vite source.
// Never point this runner at the daily API; workflow projection is explicitly adapted below.
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { modelCatalog } from './responsive-populated-seed.mjs';
import { chromium } from 'playwright';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { buildApp } from '../../apps/api/dist/app.js';
const loaded = await loadConfig('.local/test-database.yaml');
assert(loaded.database, 'Independent TEST database required');
const schema = `responsive_${randomBytes(8).toString('hex')}`;
const connection = new URL(loaded.database.connectionString);
connection.searchParams.set('options', `-c search_path=${schema} -c transaction_timeout=30s`);
const database = { ...loaded.database, connectionString: connection.toString(), schema };
const pool = createPool(database, () => {});
const directory = await mkdtemp(join(tmpdir(), 'keeco-layout-data-'));
const evidence = resolve(process.env.LAYOUT_EVIDENCE ?? '.local/responsive-populated');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((r) => socket.listen(0, '127.0.0.1', r));
const port = socket.address().port;
await new Promise((r) => socket.close(r));
const origin = `http://127.0.0.1:${port}`,
  cookieName = `layout_${schema}`;
const report = {
  checks: [],
  failures: [],
  apiErrors: [],
  pageErrors: [],
  seeded: {},
  cleaned: false
};
let app, browser, hub;
try {
  await migrate(pool, resolve('migrations'), schema);
  const catalog = modelCatalog(newEntityId, createHash);
  hub = createHttpServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({ catalog, meta: { state: 'live', checkedAt: new Date().toISOString() } })
    );
  });
  await new Promise((r) => hub.listen(0, '127.0.0.1', r));
  const hubOrigin = `http://127.0.0.1:${hub.address().port}`;
  const config = configSchema.parse({
    modelHub: {
      origin: hubOrigin,
      publicUrl: hubOrigin,
      cacheFile: join(directory, 'model-hub.json')
    },
    database,
    artifacts: { directory },
    server: { host: '127.0.0.1', port },
    identity: { mode: 'local-default', localOrigin: origin, cookieName },
    runtime: { tenantId: newEntityId() },
    dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
    secrets: { masterKey: randomBytes(32).toString('base64') },
    logging: { level: 'silent' }
  });
  app = (await buildApp(config)).app;
  await app.listen({ host: '127.0.0.1', port });
  const boot = await fetch(origin + '/api/v1/auth/local-default', {
    method: 'POST',
    headers: { origin, 'x-keeco-local-bootstrap': '1', 'content-type': 'application/json' },
    body: '{}'
  });
  assert.equal(boot.status, 200);
  const cookie = boot.headers
    .getSetCookie()
    .find((x) => x.startsWith(cookieName + '='))
    .split(';')[0];
  const api = async (path, body, method) => {
    const r = await fetch(origin + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const data = await r.json();
    if (!r.ok) throw new Error(`${r.status} ${path}`);
    return data;
  };
  const me = await api('/api/v1/me');
  const insert = async (table, row) => {
    const keys = Object.keys(row);
    await pool.query(
      `INSERT INTO "${table}" (${keys.map((k) => '"' + k + '"').join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')})`,
      Object.values(row)
    );
    report.seeded[table] = (report.seeded[table] ?? 0) + 1;
  };
  const seed = await import('./responsive-populated-seed.mjs');
  const seeded = await seed.seed({
    api,
    pool,
    insert,
    me,
    newEntityId,
    createHash,
    randomBytes,
    config,
    report
  });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.context().addCookies([
    {
      name: cookieName,
      value: cookie.slice(cookieName.length + 1),
      url: origin,
      httpOnly: true,
      sameSite: 'Lax'
    }
  ]);
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
  );
  page.on('pageerror', (e) => report.pageErrors.push(e.message));
  page.on('response', async (r) => {
    if (r.url().includes('/api/')) {
      if (r.status() >= 400)
        report.apiErrors.push({ path: new URL(r.url()).pathname, status: r.status() });
    }
  });
  report.contractAdapter =
    'Workflow catalog: persisted rows read through /api/v1/workflows; /api/self/v1/workflows is currently an empty compatibility route.';
  await page.route('**/api/self/v1/workflows*', async (route) =>
    route.fulfill({ json: { data: await api('/api/v1/workflows') } })
  );
  const routes =
    process.env.LAYOUT_ROUTES?.split(',').map((route) =>
      route === '/session/history' ? report.sessionRoute : route
    ) ?? seeded.routes;
  const sizes = (process.env.LAYOUT_SIZES ?? '1280x650,800x650,390x844')
    .split(',')
    .map((x) => x.split('x').map(Number));
  for (const [width, height] of sizes)
    for (const route of routes) {
      await page.setViewportSize({ width, height });
      await page.goto(origin + route, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.unified-workspace');
      await page.waitForTimeout(900);
      const welcome = page.getByRole('dialog').filter({ hasText: '欢迎使用 KeeCo' });
      if (await welcome.isVisible())
        await welcome.getByRole('button', { name: /close|关闭/i }).click();
      await page.waitForTimeout(150);
      if (
        !route.startsWith('/settings') &&
        !['/market', '/market/plugins', '/profile'].includes(route)
      )
        await page.waitForFunction(() => globalThis.document.body.innerText.includes('布局验收'));
      const capture = async (mode) => {
        const state = await page.evaluate(() => {
          const root = globalThis.document.querySelector('.unified-workspace');
          const elements = [...root.querySelectorAll('*')];
          const overflow = elements
            .filter(
              (e) =>
                e.clientWidth > 50 &&
                e.getBoundingClientRect().height > 0 &&
                e.scrollWidth > e.clientWidth + 3 &&
                ['visible', 'clip'].includes(globalThis.getComputedStyle(e).overflowX)
            )
            .map((e) => ({
              class: e.className?.toString(),
              width: e.clientWidth,
              scroll: e.scrollWidth,
              text: e.innerText?.slice(0, 100)
            }));
          const cards = [...root.querySelectorAll('.catalog-item')].map((e) => {
            const b = e.getBoundingClientRect();
            return {
              x: b.x,
              y: b.y,
              width: b.width,
              height: b.height,
              layout: e.getAttribute('data-layout')
            };
          });
          const disconnects = [...root.querySelectorAll('.connection-source > button')].map(
            (e) => ({
              width: e.clientWidth,
              height: e.clientHeight,
              whiteSpace: globalThis.getComputedStyle(e).whiteSpace
            })
          );
          return {
            text: globalThis.document.body.innerText,
            overflow: overflow.slice(0, 30),
            cards,
            disconnects
          };
        });
        const problems = [];
        if (state.overflow.length) problems.push('Uncontained horizontal overflow');
        const needsMarker =
          !route.startsWith('/settings') &&
          !['/market', '/market/plugins', '/profile'].includes(route);
        if (needsMarker && !state.text.includes('布局验收'))
          problems.push('Expected persisted records are missing');
        if (route === '/profile' && !state.text.includes('256.03万'))
          problems.push('Usage summary is not populated');
        if (route === '/market/plugins' && state.cards.length < 3)
          problems.push('Bundled plugin catalog is not populated');
        if (
          state.cards.length > 1 &&
          state.cards[0].layout === 'list' &&
          Math.abs(state.cards[0].x - state.cards[1].x) > 2
        )
          problems.push('List mode incorrectly creates columns');
        if (state.disconnects.some((b) => b.whiteSpace !== 'nowrap' || b.height > 48))
          problems.push('Disconnect action is compressed');
        await page.screenshot({
          path: join(
            evidence,
            `${width}x${height}${route.replace(/[^a-z0-9]+/gi, '-')}-${mode}.png`
          )
        });
        const check = { route, width, height, mode, ...state, problems };
        report.checks.push(check);
        if (problems.length) report.failures.push({ route, width, height, mode, problems });
        console.log(
          JSON.stringify({ route, width, height, mode, records: state.cards.length, problems })
        );
      };
      await capture('initial');
      const grid = page.getByRole('button', { name: '网格', exact: true });
      if ((await grid.count()) && (await grid.first().isVisible())) {
        await grid.first().click();
        await page.waitForTimeout(200);
        await capture('grid');
        await page.getByRole('button', { name: '列表', exact: true }).first().click();
        await page.waitForTimeout(150);
        await capture('list');
      }
      // Reveal the final row and the far-right table actions, without invoking mutations.
      const tail = page
        .locator(
          '.catalog-item, .connection-source, .app-notifications-row, .ant-table-tbody > tr, .file-system-entry, .knowledge-entry, .sess-hl-row'
        )
        .last();
      if (await tail.count()) {
        await tail.scrollIntoViewIfNeeded();
        await page
          .locator('.ant-table-content, .ant-table-body')
          .evaluateAll((es) => es.forEach((e) => (e.scrollLeft = e.scrollWidth)));
        await page.waitForTimeout(150);
        await capture('last-row');
        const action = tail.locator('button').last();
        if (await action.count()) {
          await action.scrollIntoViewIfNeeded();
          const box = await action.boundingBox();
          if (
            !box ||
            box.x < 0 ||
            box.x + box.width > width + 2 ||
            box.y < 0 ||
            box.y + box.height > height + 2
          )
            report.failures.push({
              route,
              width,
              height,
              problems: ['Final row action cannot be reached']
            });
        }
      }
    }
  assert.equal(report.failures.length, 0, JSON.stringify(report.failures));
  assert.equal(report.pageErrors.length, 0, 'Browser runtime errors');
} catch (error) {
  report.error = String(error.stack);
  console.error(report.error);
  process.exitCode = 1;
} finally {
  const cleanupErrors = [];
  for (const clean of [
    () => browser?.close(),
    () => app?.close(),
    () => hub && new Promise((r) => hub.close(r)),
    () => pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`),
    () => pool.end(),
    () => rm(directory, { recursive: true, force: true })
  ]) {
    try {
      await clean();
    } catch (error) {
      cleanupErrors.push(String(error));
    }
  }
  report.cleaned = cleanupErrors.length === 0;
  if (cleanupErrors.length) {
    report.cleanupErrors = cleanupErrors;
    process.exitCode = 1;
  }
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
}
