/** Shared clone UI, isolated account/database, real container Git and a fixed provider fixture. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import { cp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  ContainerRepositoryCloneRunner,
  ContainerRepositoryGitRuntime
} from '@keeco/execution-plane';
import { buildApp } from '../../apps/api/dist/app.js';
import { boundedTestDatabase, dropTestSchema } from '../../tests/helpers/bounded-test-database.ts';
import { mkDockerMountableDir } from '../../tests/helpers/docker-mountable.ts';

const root = await realpath(mkDockerMountableDir('clone-server-browser'));
const evidence = resolve('.local/repository-clone-server-acceptance');
await mkdir(evidence, { recursive: true });
const schema = `clone_browser_${randomBytes(8).toString('hex')}`;
const originalLookup = dns.lookup;
dns.lookup = (hostname, options) =>
  hostname === 'github.com'
    ? Promise.resolve([{ address: '8.8.8.8', family: 4 }])
    : originalLookup(hostname, options);
syncBuiltinESMExports();
const report = {
  isolated: true,
  realContainers: true,
  realRemoteAuthentication: false,
  checks: [],
  uiErrors: [],
  passed: false,
  cleaned: false
};
let app, pool, browser, vite, release, page;
let downloadReady;
const firstDownload = new Promise((done) => {
  downloadReady = done;
});
try {
  const loaded = await loadConfig('.local/test-database.yaml');
  assert.ok(loaded.database, 'Dedicated TEST database required');
  const database = boundedTestDatabase(loaded.database, schema);
  pool = createPool(database, () => {});
  await migrate(pool, resolve('migrations'), schema);
  const source = join(root, 'source');
  await mkdir(source);
  const env = {
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.test',
    GIT_COMMITTER_NAME: 'Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.test'
  };
  const git = (args) => execFileSync('git', args, { cwd: source, env, stdio: 'pipe' });
  git(['init', '-b', 'main']);
  await mkdir(join(source, 'src'));
  await mkdir(join(source, '.vscode'));
  await writeFile(join(source, 'src/main.ts'), 'export const message = "managed repository";\n');
  await writeFile(join(source, '.vscode/settings.json'), '{"managed":true}\n');
  git(['add', '.']);
  git(['commit', '-qm', 'Initial']);
  const runner = new ContainerRepositoryCloneRunner({
    runtime: async (destination) => {
      const runtime = await ContainerRepositoryGitRuntime.create({
        temporaryRoot: destination,
        objectDirectory: destination,
        maximumTimeoutMs: 600_000
      });
      let control;
      return {
        temporaryDirectory: async () => {
          control = await runtime.temporaryDirectory();
          await cp(source, join(control, 'fixture'), { recursive: true });
          return control;
        },
        run: (command, network) =>
          runtime.run(
            {
              ...command,
              args: [
                '-c',
                'protocol.file.allow=always',
                ...command.args.map((arg) =>
                  arg === 'https://github.com/owner/app.git' && command.args.includes('clone')
                    ? join(control, 'fixture')
                    : arg
                )
              ]
            },
            network
          )
      };
    }
  });
  vite = await createViteServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite-cache'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }
  });
  await vite.listen();
  const repository = {
    id: 42,
    owner: { login: 'owner' },
    name: 'app',
    private: true,
    default_branch: 'main',
    description: '项目仓库隔离验收'
  };
  ({ app } = await buildApp(
    configSchema.parse({
      database,
      projects: { workspacesDirectory: join(root, 'workspaces') },
      artifacts: { directory: join(root, 'attachments') },
      identity: { cookieName: `keeco_${schema}` },
      secrets: { masterKey: randomBytes(32).toString('base64') },
      dev: { ui: { upstream: `http://127.0.0.1:${vite.httpServer.address().port}` } },
      logging: { level: 'silent' }
    }),
    {
      repositoryHosting: {
        github: {
          transport: {
            get: async ({ url }) => {
              const path = new URL(url).pathname;
              return {
                status: 200,
                json:
                  path === '/user'
                    ? { id: 1, login: 'owner' }
                    : path === '/user/repos'
                      ? [repository]
                      : path.endsWith('/branches')
                        ? [{ name: 'main', commit: { sha: 'a'.repeat(40) } }]
                        : repository
              };
            }
          }
        }
      },
      repositoryCloneRunner: {
        run: async (input) => {
          await runner.run(input);
          // Delay only publication so the UI can observe a real completed download
          // before close/reopen or cancellation. No progress percentage is invented.
          await new Promise((resolveGate, reject) => {
            const stop = () => {
              input.signal.removeEventListener('abort', stop);
              reject(new Error('stopped'));
            };
            release = () => {
              input.signal.removeEventListener('abort', stop);
              resolveGate();
            };
            downloadReady();
            if (input.signal.aborted) stop();
            else input.signal.addEventListener('abort', stop, { once: true });
          });
        }
      }
    }
  ));
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1512, height: 982 },
    extraHTTPHeaders: { origin }
  });
  const registered = await context.request.post(`${origin}/api/v1/auth/register`, {
    data: { email: 'clone-ui@example.test', password: 'Isolated-clone-ui-123' }
  });
  assert.equal(registered.status(), 201);
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => report.uiErrors.push(error.message));
  await page.goto(`${origin}/profile/connections`);
  const openBrowser = async () => {
    await page.getByRole('button', { name: '代码仓库', exact: true }).click();
    return page.getByRole('dialog', { name: '代码仓库', exact: true });
  };
  let dialog = await openBrowser();
  await dialog.getByRole('button', { name: '连接账号', exact: true }).click();
  await dialog.getByLabel('访问令牌', { exact: true }).fill('isolated-clone-ui-token');
  await dialog.getByRole('button', { name: '验证并连接', exact: true }).click();
  await dialog.getByText('owner/app', { exact: true }).click();
  await dialog.getByRole('button', { name: '克隆为项目', exact: true }).click();
  assert.equal(await dialog.getByRole('button', { name: '选择保存位置' }).count(), 0);
  await dialog.getByRole('textbox', { name: '项目名称', exact: true }).fill('仓库项目');
  await page.screenshot({ path: join(evidence, 'project-clone-form.png'), animations: 'disabled' });
  await dialog.getByRole('button', { name: '允许并开始克隆', exact: true }).click();
  await dialog.getByText('写入文件', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(
    (await (await context.request.get(`${origin}/api/v1/repository-clones`)).json()).clones[0]
      .status,
    'running'
  );
  await firstDownload;
  release();
  dialog = await openBrowser();
  await dialog.getByRole('link', { name: '打开项目', exact: true }).click();
  await page.waitForURL(/\/session\?project=/);
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: '先看看工作台', exact: true }).click();
  await page
    .locator('.sess-project-context:visible')
    .getByRole('button', { name: '选择项目', exact: true })
    .click();
  await page.getByRole('button', { name: '浏览项目文件', exact: true }).click();
  const tree = page
    .locator('.sess-tabs .file-navigation-rail')
    .getByRole('tree', { name: '项目文件' });
  await tree.getByText('src', { exact: true }).click();
  await tree.getByText('main.ts', { exact: true }).click();
  await page.getByRole('tab', { name: 'main.ts', exact: true }).waitFor();
  await page.locator('.workspace-file-editor:visible .monaco-editor').waitFor();
  const history = page.getByRole('navigation', { name: '会话历史' });
  assert.ok(await history.getByRole('link', { name: '新会话', exact: true }).isVisible());
  assert.equal(await history.getByRole('tree', { name: '项目文件' }).count(), 0);
  await page.screenshot({
    path: join(evidence, 'project-clone-files.png'),
    animations: 'disabled'
  });
  report.checks.push(
    'shared project clone form grants its operation, survives dialog close, opens the project file tab and editor while preserving global project/session navigation'
  );
  await page.goto(`${origin}/profile/connections`);
  dialog = await openBrowser();
  await dialog.locator('.repository-browser').getByText('owner/app', { exact: true }).click();
  await dialog.getByRole('button', { name: '克隆为项目', exact: true }).click();
  await dialog.getByRole('textbox', { name: '项目名称', exact: true }).fill('取消项目');
  await dialog.getByRole('button', { name: '开始克隆', exact: true }).click();
  await dialog.getByText('写入文件', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: '停止克隆', exact: true }).click();
  await dialog.getByText('已停止', { exact: true }).waitFor();
  assert.equal(
    (await (await context.request.get(`${origin}/api/v1/projects`)).json()).projects.length,
    1
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: join(evidence, 'project-clone-mobile.png'),
    animations: 'disabled'
  });
  const box = await dialog.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 391);
  assert.ok(await dialog.getByRole('button', { name: '克隆为项目', exact: true }).isVisible());
  report.checks.push(
    'cancellation confirms terminal state without a second project; shared dialog remains inside the narrow viewport'
  );
  assert.deepEqual(report.uiErrors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error?.stack ?? error);
  if (page) {
    report.pageText = (
      await page
        .locator('body')
        .innerText()
        .catch(() => '')
    ).slice(0, 8000);
    await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  release?.();
  await app?.close();
  await vite?.close();
  if (pool) {
    try {
      await dropTestSchema(pool, schema);
    } finally {
      await pool.end();
    }
  }
  await rm(root, { recursive: true, force: true });
  dns.lookup = originalLookup;
  syncBuiltinESMExports();
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
