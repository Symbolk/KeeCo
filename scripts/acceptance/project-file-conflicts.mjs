/** Real file conflicts through the shared editor, isolated SQLite and temporary files only. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { createServer as createViteServer } from 'vite';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-file-conflict-')));
const evidence = resolve('.local/project-file-conflicts-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const report = {
  isolated: true,
  realModel: false,
  checks: [],
  uiErrors: [],
  passed: false,
  cleaned: false
};
let host, browser, vite;
try {
  const directory = join(root, '文件冲突验收');
  await mkdir(directory);
  await writeFile(join(directory, 'source.ts'), 'export const answer = 1;\n');
  vite = await createViteServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite-cache'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }
  });
  await vite.listen();
  const uiUpstream = `http://127.0.0.1:${vite.httpServer.address().port}`;
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'isolated_file_conflicts'
      },
      dev: { ui: { upstream: uiUpstream } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'file-conflicts',
        state: async () => 'available',
        current: async () => ({ keyId: 'file-conflicts', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => directory
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  const login = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(login.status(), 200);
  const post = async (path, data) => {
    const response = await context.request.post(`${origin}${path}`, { data, headers: { origin } });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  const { selection } = await post('/api/v1/projects/local-folder/choose', {});
  const { project } = await post('/api/v1/projects/local-folder/create', {
    name: '文件冲突验收',
    selectionToken: selection.token,
    commandKey: 'file-conflicts-project'
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.uiErrors.push(error.message));
  await page.goto(`${origin}/session?project=${project.id}`, { waitUntil: 'networkidle' });
  const welcome = page.getByRole('heading', { name: '欢迎使用 KeeCo', exact: true });
  if (await welcome.isVisible()) {
    await page.keyboard.press('Escape');
    await welcome.waitFor({ state: 'hidden' });
  }
  await page.getByRole('tab', { name: '文件', exact: true }).click();
  await page
    .getByRole('tree', { name: '项目文件' })
    .getByText('source.ts', { exact: true })
    .click();
  const editor = page.locator('.workspace-file-editor:visible .monaco-editor');
  await editor.waitFor();
  await editor.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('export const answer = 42;');
  const dirtyTab = page
    .locator('[data-tab-key][data-dirty="true"]')
    .filter({ has: page.getByRole('tab', { name: /^source\.ts/ }) });
  await dirtyTab.waitFor();
  await writeFile(join(directory, 'source.ts'), 'export const answer = 2;\n');
  await page.evaluate(
    (id) =>
      globalThis.window.dispatchEvent(
        new globalThis.CustomEvent('keeco-project-files-changed', { detail: id })
      ),
    project.id
  );
  const comparison = page.getByRole('region', { name: '文件最新版本与未保存草稿差异' });
  await comparison.locator('diffs-container').waitFor();
  await comparison.getByText('export const answer = 2;', { exact: false }).waitFor();
  await comparison.getByText('export const answer = 42;', { exact: false }).waitFor();
  assert.ok(await page.getByRole('button', { name: '保存', exact: true }).isDisabled());
  assert.ok(await page.getByRole('navigation', { name: '会话历史' }).isVisible());
  await comparison.getByRole('button', { name: '并排查看', exact: true }).click();
  await page.screenshot({ path: join(evidence, 'draft-comparison.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await comparison.getByRole('button', { name: '切换内联', exact: true }).click();
  assert.ok(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1
    )
  );
  await page.screenshot({
    path: join(evidence, 'draft-comparison-narrow.png'),
    animations: 'disabled'
  });
  await page.evaluate(() => globalThis.document.documentElement.classList.add('theme-dark'));
  await page.screenshot({
    path: join(evidence, 'draft-comparison-dark.png'),
    animations: 'disabled'
  });
  await page.evaluate(() => globalThis.document.documentElement.classList.remove('theme-dark'));
  await page.setViewportSize({ width: 1512, height: 982 });
  report.checks.push(
    'Real external edit preserves the draft, disables save, renders both highlighted versions in inline/split views, keeps global navigation and fits 390px'
  );
  await page.getByRole('button', { name: '保留草稿并继续编辑', exact: true }).click();
  await page.getByRole('button', { name: '返回核对', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(await readFile(join(directory, 'source.ts'), 'utf8'), 'export const answer = 2;\n');
  await page.getByRole('button', { name: '保留草稿并继续编辑', exact: true }).click();
  await page.getByRole('button', { name: '保留草稿继续', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await dirtyTab.waitFor({ state: 'hidden' });
  assert.equal(await readFile(join(directory, 'source.ts'), 'utf8'), 'export const answer = 42;');
  report.checks.push(
    'Cancel leaves the actual file unchanged; explicit confirmation and version-checked save persist the draft to the actual project'
  );
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: '文件', exact: true }).click();
  await page
    .getByRole('tree', { name: '项目文件' })
    .getByText('source.ts', { exact: true })
    .click();
  await editor.getByText('export const answer = 42;', { exact: false }).waitFor();
  assert.equal(await dirtyTab.count(), 0);
  report.checks.push('Reload restores the saved file with no stale conflict or dirty marker');
  assert.deepEqual(report.uiErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) {
    report.visibleText = (await page.locator('body').innerText()).slice(-5000);
    await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
