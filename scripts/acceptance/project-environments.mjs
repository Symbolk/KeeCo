/** Isolated HTTP/UI/cache acceptance. Only the package download port uses a local tar fixture. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { configSchema } from '@keeco/config';
import { createNpmDependencyRuntime } from '@keeco/execution-plane';
import { LocalProjectEnvironments } from '@keeco/plugins/builtin/project-files';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-environment-browser-')));
const evidence = resolve('.local/project-environment-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const report = {
  isolated: true,
  realModel: false,
  downloads: 'local tar fixture through trusted runtime port',
  checks: [],
  pageErrors: [],
  passed: false,
  cleaned: false
};
let host, browser, vite, owner;
try {
  vite = await createViteServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }
  });
  await vite.listen();
  const repository = join(root, 'sample');
  await mkdir(repository);
  const pack = join(root, 'package');
  await mkdir(pack);
  await writeFile(
    join(pack, 'package.json'),
    JSON.stringify({ name: 'keeco-environment-fixture', version: '1.0.0', main: 'index.js' })
  );
  await writeFile(join(pack, 'index.js'), 'module.exports = 42;');
  await promisify(execFile)('tar', ['-czf', join(root, 'package.tgz'), '-C', root, 'package']);
  const archive = await readFile(join(root, 'package.tgz'));
  const integrity = `sha512-${createHash('sha512').update(archive).digest('base64')}`;
  const manifest = JSON.stringify({
    name: 'sample',
    dependencies: { 'keeco-environment-fixture': '1.0.0' }
  });
  const lock = JSON.stringify({
    name: 'sample',
    lockfileVersion: 3,
    packages: {
      '': { dependencies: { 'keeco-environment-fixture': '1.0.0' } },
      'node_modules/keeco-environment-fixture': {
        version: '1.0.0',
        resolved:
          'https://registry.npmjs.org/keeco-environment-fixture/-/keeco-environment-fixture-1.0.0.tgz',
        integrity
      }
    }
  });
  await writeFile(join(repository, 'package.json'), manifest);
  await writeFile(join(repository, 'package-lock.json'), lock);
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'environment_acceptance'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      dev: { ui: { upstream: `http://127.0.0.1:${vite.httpServer.address().port}` } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => repository
      }
    }
  );
  let pendingDownload = false;
  const coding = host.runtime.context.localCoding;
  owner = new LocalProjectEnvironments(coding.files.db, coding.files, join(root, 'cache'), {
    ...createNpmDependencyRuntime(),
    download: async ({ signal }) => {
      if (pendingDownload)
        await new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          if (signal.aborted) reject(signal.reason);
        });
      return [{ bytes: archive, integrity }];
    }
  });
  await owner.initialize();
  coding.environments = owner;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  assert.equal(
    (
      await context.request.post(`${origin}/api/v1/auth/local-default`, {
        headers: {
          origin,
          'x-keeco-local-bootstrap': '1',
          'x-keeco-local-proof': host.issueLocalBootstrapProof()
        },
        data: {}
      })
    ).status(),
    200
  );
  const post = async (path, data) => {
    const response = await context.request.post(`${origin}${path}`, { headers: { origin }, data });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  const { selection } = await post('/api/v1/projects/local-folder/choose', {});
  const { project } = await post('/api/v1/projects/local-folder/create', {
    name: '依赖开发项目',
    commandKey: 'environment-browser-project',
    selectionToken: selection.token
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  await page.goto(`${origin}/session?project=${project.id}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: '文件', exact: true }).click();
  const rail = page.locator('.sess-tabs .file-navigation-rail');
  await rail.getByRole('button', { name: '项目依赖', exact: true }).click();
  const panel = page.getByRole('region', { name: '项目依赖', exact: true });
  await panel.getByText('未准备', { exact: true }).waitFor();
  assert.ok(await page.getByRole('navigation', { name: '会话历史' }).isVisible());
  assert.ok(await rail.getByRole('tree', { name: '项目文件' }).isVisible());
  report.checks.push(
    'dependency tab keeps global project/session navigation and the in-tab file tree'
  );
  await panel.getByRole('button', { name: '准备依赖', exact: true }).click();
  await panel.getByText('已就绪', { exact: true }).waitFor();
  await panel.getByRole('button', { name: '取消准备', exact: true }).waitFor({ state: 'hidden' });
  assert.ok(await panel.getByRole('button', { name: '已准备当前依赖', exact: true }).isDisabled());
  const cacheUrl = `${origin}/api/v1/projects/${project.id}/workspace/environment/cache`;
  assert.equal((await (await context.request.get(cacheUrl)).json()).bytes, archive.length);
  report.checks.push(
    'authenticated preparation writes the actual archive and the UI reflects ready state'
  );
  await page.screenshot({ path: join(evidence, 'ready-light.png'), animations: 'disabled' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => globalThis.document.querySelector('.self-theme.theme-dark'));
  await page.screenshot({ path: join(evidence, 'ready-dark.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(evidence, 'ready-mobile.png'), animations: 'disabled' });
  assert.ok(
    await panel.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return (
        box.x >= 0 &&
        box.right <= globalThis.innerWidth + 1 &&
        element.scrollWidth <= element.clientWidth + 1
      );
    })
  );
  report.checks.push('dependency panel fits 390px and renders shared dark/light themes');
  await page.setViewportSize({ width: 1512, height: 982 });
  await page.emulateMedia({ colorScheme: 'light' });
  await writeFile(join(repository, 'package-lock.json'), `${lock}\n`);
  await panel.getByRole('button', { name: '刷新依赖状态' }).click();
  await panel.getByText('依赖已变化', { exact: true }).waitFor();
  await panel.getByRole('button', { name: '清理缓存', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: '清理本项目依赖缓存？' });
  assert.equal((await (await context.request.get(cacheUrl)).json()).bytes, archive.length);
  await confirmation.getByRole('button', { name: '确认', exact: true }).click();
  await panel.getByText('本项目依赖缓存已清理。', { exact: true }).waitFor();
  assert.equal((await (await context.request.get(cacheUrl)).json()).bytes, 0);
  report.checks.push(
    'changed manifests are stale; confirmation gates real cache deletion while preserving source'
  );
  pendingDownload = true;
  await panel.getByRole('button', { name: '更新依赖', exact: true }).click();
  await panel.getByRole('button', { name: '取消准备', exact: true }).waitFor();
  await page.getByRole('tab', { name: /依赖开发项目 · 文件/, exact: true }).click();
  await page.getByRole('tab', { name: '项目依赖', exact: true }).click();
  await panel.getByRole('button', { name: '取消准备', exact: true }).click();
  await panel.getByText('已中断', { exact: true }).waitFor();
  report.checks.push(
    'preparation survives tab navigation and explicit cancellation reaches the running downloader'
  );
  pendingDownload = false;
  await panel.getByRole('button', { name: '更新依赖', exact: true }).click();
  await panel.getByText('已就绪', { exact: true }).waitFor();
  await writeFile(join(repository, 'package-lock.json'), '{invalid');
  await panel.getByRole('button', { name: '刷新依赖状态' }).click();
  await panel.getByRole('alert').waitFor();
  report.finalPanel = await panel.ariaSnapshot();
  assert.equal(
    await panel.getByRole('button', { name: '清理缓存', exact: true }).isDisabled(),
    false
  );
  assert.equal(await readFile(join(repository, 'package.json'), 'utf8'), manifest);
  report.checks.push(
    'unreadable manifests do not hide owned cache cleanup or overwrite project source'
  );
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: join(evidence, 'failure.png') })
    .catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await owner?.dispose();
  await host?.close();
  await vite?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
