// Real project persistence in disposable SQLite; no model calls or model substitutes.
// The native directory chooser is a controlled host port over real temporary directories.
/* global document, localStorage, window, StorageEvent */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-create-project-')));
const evidence = resolve(process.argv[2] || '.local/design-tokens/current');
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  nativeChooser: 'controlled host port; OS picker not exercised',
  checks: [],
  pageErrors: []
};
let host, browser;
try {
  await mkdir(evidence, { recursive: true });
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  const firstFolder = join(root, '第一份项目');
  const secondFolder = join(root, '第二份项目');
  await mkdir(firstFolder);
  await mkdir(secondFolder);
  let nextFolder = firstFolder;
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `create_project_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'create-project-acceptance',
        state: async () => 'available',
        current: async () => ({ keyId: 'create-project-acceptance', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => nextFolder
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const auth = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(auth.status(), 200);
  const page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  await page.goto(`${origin}/session`, { waitUntil: 'networkidle' });
  const dialog = page.getByRole('dialog', { name: '创建项目', exact: true });
  const name = dialog.getByRole('textbox', { name: '项目名称', exact: true });
  const open = async () => {
    await page.getByRole('button', { name: '选择项目', exact: true }).click();
    await page
      .locator('.sess-project-picker')
      .getByRole('button', { name: '新建项目', exact: true })
      .click();
    await dialog.waitFor();
    await name.waitFor();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('placeholder') === '项目名称'
    );
    await page.locator('.ant-modal:not(.ant-zoom-appear):not(.ant-zoom-enter)').waitFor();
  };
  for (const mode of ['light', 'dark']) {
    await page.evaluate((value) => {
      localStorage.setItem('tlaic.app.themeMode', value);
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'tlaic.app.themeMode', newValue: value })
      );
    }, mode);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${origin}/session`, { waitUntil: 'networkidle' });
      await open();
      await name.fill('设计令牌验收草稿');
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({
        path: join(evidence, `${mode}-${width}-project.png`),
        animations: 'disabled'
      });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      for (const [label, route] of [
        ['settings', '/settings?section=appearance'],
        ['skills', '/market/skills'],
        ['plugins', '/market/plugins']
      ]) {
        await page.goto(`${origin}${route}`, { waitUntil: 'networkidle' });
        await page.evaluate(() => {
          for (const element of document.querySelectorAll(
            '.settings-layout-panel, .app-settings-page-body'
          ))
            element.scrollTop = 0;
        });
        await page.screenshot({
          path: join(evidence, `${mode}-${width}-${label}.png`),
          animations: 'disabled'
        });
        const dimensions = await page.evaluate(() => ({
          client: document.documentElement.clientWidth,
          scroll: document.documentElement.scrollWidth
        }));
        assert.ok(dimensions.scroll <= dimensions.client + 1, `${label} overflows at ${width}`);
        report.checks.push({ mode, width, label, dimensions });
      }
    }
  }
  await page.goto(origin + '/market/plugins', { waitUntil: 'networkidle' });
  const directory = page.locator('.plugin-directory');
  const title = page.locator('.catalog-page-header h1');
  for (const width of [1440, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1000 });
    const contentBox = await directory.boundingBox();
    const titleBox = await title.boundingBox();
    assert.ok(contentBox && titleBox, 'Plugin directory and title are visible');
    assert.equal(contentBox.width, 960, `Plugin directory width at ${width}px`);
    assert.ok(Math.abs(titleBox.x - contentBox.x) <= 1, 'Directory and title align');
  }
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
