/** Real local APIs with disposable data; no provider authorization or model invocation. */
/* global document, innerWidth */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-sidebar-capabilities-'));
const evidence = resolve('.local/sidebar-capabilities');
await mkdir(evidence, { recursive: true });
const report = { passed: false, cleaned: false, checks: [], errors: [] };
let host, browser, page;
const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));
const origin = `http://127.0.0.1:${port}`;
try {
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `isolated_sidebar_${process.pid}`
      },
      personal: {
        dataRoot: join(root, 'data'),
        externalAgents: {
          codex: null,
          claudeCode: null,
          opencode: null,
          zcode: null,
          workbuddy: null
        }
      },
      artifacts: { directory: join(root, 'attachments') },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'sidebar-test',
        state: async () => 'available',
        current: async () => ({ keyId: 'sidebar-test', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const auth = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(auth.status(), 200);
  page = await context.newPage();
  await page.addLocatorHandler(
    page
      .getByRole('dialog')
      .filter({ has: page.getByRole('heading', { name: '连接模型', exact: true }) }),
    async (dialog) => {
      await dialog.locator('.ant-modal-close').click();
    }
  );
  page.on('response', async (response) => {
    if (response.status() >= 400 && response.url().includes('/api/')) {
      report.errors.push(`HTTP ${response.status()} ${response.url()}`);
    }
  });
  page.on('pageerror', (error) => report.errors.push(String(error)));
  const entries = [
    ['插件', '/market/plugins'],
    ['技能', '/market/skills'],
    ['连接器', '/profile/connections'],
    ['能力与授权', '/authorizations']
  ];
  await page.goto(origin + '/');
  for (const [name, path] of entries) {
    await page
      .getByRole('navigation', { name: '主导航', exact: true })
      .getByRole('link', { name, exact: true })
      .click();
    await page.waitForURL(origin + path);
    await page
      .getByRole('heading', {
        name: name === '能力与授权' ? /授权/ : name,
        exact: name !== '能力与授权',
        level: 1
      })
      .waitFor();
    assert.equal(await page.getByRole('navigation', { name: '设置分类' }).count(), 0);
    await page.getByText('正在加载…', { exact: true }).waitFor({ state: 'hidden' });
    report.checks.push(`desktop direct ${name}`);
    await page.screenshot({ path: join(evidence, `desktop-${path.split('/').at(-1)}.png`) });
  }
  // Retained authorization filters survive a trip to connectors.
  const search = page.getByRole('textbox').first();
  await search.fill('browser');
  await page
    .getByRole('navigation', { name: '主导航', exact: true })
    .getByRole('link', { name: '连接器', exact: true })
    .click();
  await page
    .getByRole('navigation', { name: '主导航', exact: true })
    .getByRole('link', { name: '能力与授权', exact: true })
    .click();
  assert.equal(await search.inputValue(), 'browser');
  report.checks.push('authorization filter retained');
  await page.goto(origin + '/settings');
  const settings = page.getByRole('navigation', { name: '设置分类' });
  await settings.waitFor();
  for (const name of ['插件', '技能', '连接的服务', '授权'])
    assert.equal(await settings.getByRole('link', { name, exact: true }).count(), 0);
  report.checks.push('settings entries removed');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [name, path] of entries) {
    await page.getByRole('button', { name: '展开导航', exact: true }).click();
    const link = page
      .getByRole('navigation', { name: '应用', exact: true })
      .getByRole('link', { name: name === '能力与授权' ? '授权' : name, exact: true });
    await link.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(origin + path);
    await page
      .getByRole('heading', {
        name: name === '能力与授权' ? /授权/ : name,
        exact: name !== '能力与授权',
        level: 1
      })
      .waitFor();
    assert.equal(await page.getByRole('navigation', { name: '设置分类' }).count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: join(evidence, `mobile-${path.split('/').at(-1)}.png`) });
    report.checks.push(`mobile keyboard ${name}`);
  }
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.errors.push(String(error));
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
