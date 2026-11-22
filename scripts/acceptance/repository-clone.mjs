/** Isolated UI + real local Git; provider authentication and chooser are explicit host fixtures. */
/* global document, window */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, rm, writeFile, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const execute = promisify(execFile);
const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-repository-clone-')));
const evidence = resolve('.local/repository-clone-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`,
  key = randomBytes(32);
const source = join(root, 'source'),
  parent = join(root, 'clones');
const report = {
  isolated: true,
  upstream: 'provider protocol fixtures and real temporary local Git repository',
  realRemoteAuthentication: false,
  checks: [],
  passed: false,
  cleaned: false
};
let host,
  browser,
  page,
  release,
  cloneStarts = 0,
  mode = 'complete',
  runnerStopped = false;
try {
  await mkdir(source);
  await mkdir(parent);
  await mkdir(join(source, 'src'));
  await execute('git', ['init', '-b', 'main'], { cwd: source });
  await writeFile(join(source, 'src', 'app.ts'), 'export const message = "cloned repository";\n');
  await execute('git', ['add', '.'], { cwd: source });
  await execute(
    'git',
    [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-qm',
      'initial'
    ],
    { cwd: source }
  );
  const repository = {
    id: 2,
    owner: { login: 'fixture-owner' },
    name: 'desktop-app',
    private: true,
    default_branch: 'main',
    description: '隔离克隆验收'
  };
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'isolated_repository_clone'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'clone-fixture-key',
        state: async () => 'available',
        current: async () => ({ keyId: 'clone-fixture-key', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => parent
      },
      repositoryHosting: {
        github: {
          transport: {
            get: async ({ url }) => {
              const path = new URL(url).pathname;
              return {
                status: 200,
                json:
                  path === '/user'
                    ? { id: 1, login: 'fixture-owner' }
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
          cloneStarts++;
          await input.validate();
          input.progress('receiving', 42);
          runnerStopped = false;
          await new Promise((done, reject) => {
            release = done;
            const stop = () =>
              setTimeout(() => {
                runnerStopped = true;
                reject(new Error('fixture stopped'));
              }, 500);
            if (input.signal.aborted) stop();
            else input.signal.addEventListener('abort', stop, { once: true });
          });
          assert.ok(['complete', 'recover'].includes(mode));
          await execute('git', ['clone', '--', source, input.destination], {
            signal: input.signal
          });
          await execute('git', ['remote', 'set-url', 'origin', input.repository.cloneUrl], {
            cwd: input.destination
          });
          await input.validate();
          runnerStopped = true;
        }
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1512, height: 982 },
    extraHTTPHeaders: { origin }
  });
  const boot = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    data: {},
    headers: {
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    }
  });
  assert.equal(boot.status(), 200);
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  report.requests = [];
  report.errors = errors;
  page.on('response', async (response) => {
    if (/\/api\/v1\/projects\//.test(response.url()))
      report.requests.push({
        url: response.url(),
        status: response.status(),
        ...(response.status() >= 400
          ? { error: (await response.text().catch(() => '')).slice(0, 1500) }
          : {})
      });
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/profile/connections`);
  const openBrowser = async () => {
    await page.getByRole('button', { name: '代码仓库', exact: true }).click();
    return page.getByRole('dialog', { name: '代码仓库', exact: true });
  };
  let dialog = await openBrowser();
  await dialog.getByRole('button', { name: '连接账号', exact: true }).click();
  await dialog.getByLabel('访问令牌', { exact: true }).fill('isolated-clone-fixture-token');
  await dialog.getByRole('button', { name: '验证并连接', exact: true }).click();
  await dialog.getByText('fixture-owner/desktop-app', { exact: true }).click();
  await dialog.getByRole('button', { name: '克隆到本机', exact: true }).click();
  await dialog.getByRole('button', { name: '选择保存位置', exact: true }).click();
  await dialog.getByText(parent, { exact: true }).waitFor();
  await dialog.getByRole('button', { name: '允许并开始克隆', exact: true }).click();
  await dialog.getByText('接收对象 · 42%', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'clone-progress.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  const active = await (await context.request.get(`${origin}/api/v1/repository-clones`)).json();
  assert.equal(active.clones[0].status, 'running');
  release();
  dialog = await openBrowser();
  const open = dialog.getByRole('link', { name: '打开项目', exact: true });
  await open.waitFor();
  await page.screenshot({ path: join(evidence, 'clone-completed.png'), animations: 'disabled' });
  await open.click();
  await page.waitForURL(/\/session\?project=/);
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForLoadState('networkidle');
  const welcome = page.getByRole('heading', { name: '欢迎使用 KeeCo', exact: true });
  if (await welcome.isVisible()) {
    await page.keyboard.press('Escape');
    await welcome.waitFor({ state: 'hidden' });
  }
  await page
    .locator('.sess-project-context:visible')
    .getByRole('button', { name: '选择项目', exact: true })
    .click();
  await page.getByRole('button', { name: '浏览项目文件', exact: true }).click();
  const history = page.getByRole('navigation', { name: '会话历史' });
  assert.ok(await history.getByRole('link', { name: '新会话', exact: true }).isVisible());
  assert.equal(await history.getByRole('tree', { name: '项目文件' }).count(), 0);
  await page.getByRole('tab', { name: / · 文件$/ }).waitFor();
  const tree = page
    .locator('.sess-tabs .file-navigation-rail')
    .getByRole('tree', { name: '项目文件' });
  await tree.getByText('src', { exact: true }).click();
  await tree.getByText('app.ts', { exact: true }).dblclick();
  await page.getByRole('tab', { name: 'app.ts', exact: true }).waitFor();
  await page.locator('.workspace-file-editor:visible .monaco-editor').waitFor();
  assert.equal(
    await readFile(join(parent, 'desktop-app', 'src', 'app.ts'), 'utf8'),
    'export const message = "cloned repository";\n'
  );
  assert.ok(await history.getByRole('link', { name: '新会话', exact: true }).isVisible());
  await page.screenshot({
    path: join(evidence, 'cloned-project-tree.png'),
    animations: 'disabled'
  });
  report.checks.push(
    'explicit grant and host directory consent start cloning; closing the dialog keeps the job running; completion opens the bound project and real nested file in the shared tree and editor'
  );
  await page.goto(`${origin}/profile/connections`);
  dialog = await openBrowser();
  await dialog
    .locator('.repository-browser')
    .getByText('fixture-owner/desktop-app', { exact: true })
    .click();
  await dialog.getByRole('button', { name: '克隆到本机', exact: true }).click();
  await dialog.getByRole('button', { name: '选择保存位置', exact: true }).click();
  await dialog.getByLabel('仓库文件夹名称', { exact: true }).fill('cancelled-app');
  mode = 'cancel';
  await dialog.getByRole('button', { name: '开始克隆', exact: true }).click();
  await dialog.getByText('接收对象 · 42%', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: '停止克隆', exact: true }).click();
  await dialog.getByText('正在停止…', { exact: true }).waitFor();
  assert.equal(runnerStopped, false);
  await dialog.getByText('已停止', { exact: true }).waitFor();
  assert.equal(runnerStopped, true);
  const projects = await (await context.request.get(`${origin}/api/v1/projects`)).json();
  assert.equal(projects.projects.length, 1);
  const jobs = await (await context.request.get(`${origin}/api/v1/repository-clones`)).json();
  assert.equal(jobs.clones[0].status, 'canceled');
  assert.equal(jobs.clones[0].projectId, null);
  assert.equal(JSON.stringify(jobs).includes('isolated-clone-fixture-token'), false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(evidence, 'clone-mobile.png'), animations: 'disabled' });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
    false
  );
  report.checks.push(
    'cancel remains pending until the runner stops, preserves incomplete files, creates no extra project, and the shared dialog fits a narrow viewport'
  );
  await page.setViewportSize({ width: 1512, height: 982 });
  const database = host.runtime.context.sqliteDatabase;
  const transaction = database.transaction.bind(database);
  database.transaction = async (statements) => {
    if (
      mode === 'recover' &&
      statements.some((statement) =>
        statement.sql.startsWith('UPDATE repository_clones SET record=')
      )
    )
      return transaction([
        ...statements,
        { sql: 'SELECT id FROM projects WHERE 0', expectRows: 1 }
      ]);
    return transaction(statements);
  };
  mode = 'recover';
  await dialog.getByRole('button', { name: '克隆到本机', exact: true }).click();
  await dialog.getByRole('button', { name: /^(选择|更换)保存位置$/ }).click();
  await dialog.getByLabel('仓库文件夹名称', { exact: true }).fill('recover-app');
  await dialog.getByRole('button', { name: '开始克隆', exact: true }).click();
  await dialog.getByText('接收对象 · 42%', { exact: true }).waitFor();
  release();
  const retained = dialog.locator('article').filter({ hasText: join(parent, 'recover-app') });
  await retained.getByText('克隆失败', { exact: true }).waitFor();
  mode = 'complete';
  database.transaction = transaction;
  assert.equal(
    (await (await context.request.get(`${origin}/api/v1/projects`)).json()).projects.length,
    1
  );
  await writeFile(
    join(parent, 'recover-app', 'src', 'app.ts'),
    'export const message = "retained user edit";\n'
  );
  await retained.getByRole('button', { name: '检查保留的下载', exact: true }).click();
  const recovery = page.getByRole('dialog', { name: '恢复仓库项目', exact: true });
  await recovery.getByRole('button', { name: '允许并检查下载', exact: true }).click();
  await recovery.getByText(/已核对原本地仓库目录/).waitFor();
  await page.screenshot({ path: join(evidence, 'clone-recovery.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: join(evidence, 'clone-recovery-mobile.png'),
    animations: 'disabled'
  });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
    false
  );
  await recovery.getByRole('button', { name: '允许并恢复项目', exact: true }).click();
  await recovery.waitFor({ state: 'hidden' });
  await retained.getByRole('link', { name: '打开项目', exact: true }).waitFor();
  assert.equal(cloneStarts, 3);
  assert.equal(
    (await (await context.request.get(`${origin}/api/v1/projects`)).json()).projects.length,
    2
  );
  assert.equal(
    await readFile(join(parent, 'recover-app', 'src', 'app.ts'), 'utf8'),
    'export const message = "retained user edit";\n'
  );
  report.checks.push(
    'failed native publication rolls back its project, shared recovery binds the original directory without another clone and preserves user edits; desktop and narrow recovery dialogs fit'
  );
  assert.deepEqual(errors, []);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  process.exitCode = 1;
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
