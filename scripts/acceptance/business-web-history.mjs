// Presentation acceptance of the production history component. No business DB or daily profile.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { newEntityId } from '@keeco/ids';

const root = await mkdtemp(join(tmpdir(), 'keeco-business-history-'));
const output = resolve('.local/business-web-history');
await mkdir(output, { recursive: true });
const resourceId = newEntityId(),
  runId = newEntityId();
const report = {
  presentationOnly: true,
  databaseAccess: false,
  checks: [],
  errors: [],
  cleaned: false
};
let vite, browser, page;
try {
  vite = await createServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null, proxy: {} },
    plugins: [
      {
        name: 'business-history-acceptance',
        resolveId(id) {
          if (id === '/__business-history.tsx') return '\0business-history';
        },
        load(id) {
          if (id !== '\0business-history') return;
          return `import React from 'react'; import {createRoot} from 'react-dom/client';
          import {InteractionOperationHistory} from '/app/session/InteractionOperationHistory.tsx';
          import {setupI18n} from '/shared/i18n.ts';
          import '/app/session/InteractionView.css';
          setupI18n('zh-CN');
          createRoot(document.getElementById('root')).render(React.createElement(InteractionOperationHistory,{resourceId:${JSON.stringify(resourceId)},active:true}));`;
        },
        configureServer(server) {
          server.middlewares.use(async (request, response, next) => {
            if (request.url !== '/__business-history') return next();
            response.setHeader('content-type', 'text/html');
            response.end(
              await server.transformIndexHtml(
                '/__business-history',
                '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>操作记录隔离验收</title><style>body{margin:0;font:14px system-ui}</style><div id="root"></div><script type="module" src="/__business-history.tsx"></script></html>'
              )
            );
          });
        }
      }
    ]
  });
  await vite.listen();
  const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: 'zh-CN'
  });
  let healthy = false;
  await context.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!path.startsWith('/api/')) return route.continue();
    if (!path.endsWith('/events'))
      return route.fulfill({ status: 404, json: { error: 'isolated_fixture_only' } });
    if (!healthy)
      return route.fulfill({ status: 409, json: { error: { message: 'Unavailable' } } });
    return route.fulfill({
      json: {
        events: ['running', 'verified'].map((status, index) => ({
          eventId: String(index + 1),
          type: 'resync.required',
          at: '2026-10-26T10:00:00Z',
          payload: {
            rawType: 'business.step',
            runId,
            callId: 'fixture-call',
            title: '填写客户并核验页面字段',
            status
          }
        })),
        nextCursor: null
      }
    });
  });
  page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => report.errors.push(error.message));
  await page.goto(`${base}/__business-history`);
  await page.getByRole('alert').waitFor();
  healthy = true;
  await page.getByRole('button', { name: '重试' }).focus();
  await page.keyboard.press('Enter');
  await page.getByText('结果已核验', { exact: true }).waitFor();
  assert.equal(await page.locator('li').count(), 1);
  report.checks.push('keyboard retry recovers a failed read; one call updates one row');
  await page.screenshot({ path: join(output, 'desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  const bounds = await page.getByRole('region', { name: '操作记录' }).boundingBox();
  assert.ok(bounds && bounds.width <= 390 && bounds.x >= 0);
  await page.getByRole('button', { name: '操作记录' }).focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.getByText('结果已核验', { exact: true }).isVisible(), false);
  await page.keyboard.press('Enter');
  await page.getByText('结果已核验', { exact: true }).waitFor();
  await page.screenshot({ path: join(output, 'mobile.png') });
  report.checks.push('390px layout and keyboard collapse preserve the same record');
  await page.reload();
  await page.getByText('结果已核验', { exact: true }).waitFor();
  report.checks.push('reload reconstructs history from event response');
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failure = String(error);
  if (page) {
    await page.screenshot({ path: join(output, 'failure.png') });
    await writeFile(join(output, 'failure.html'), await page.content());
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
