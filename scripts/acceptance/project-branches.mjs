/** Current workspace UI + isolated SQLite. Native chooser is an explicit test port. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-project-branches-')));
const evidence = resolve('.local/project-branches-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const key = randomBytes(32);
const report = {
  isolated: true,
  nativeChooser: 'deterministic host port',
  realModel: false,
  checks: [],
  passed: false,
  cleaned: false
};
let host, browser;
try {
  const repository = join(root, '编程项目');
  await mkdir(repository);
  const git = (...args) => promisify(execFile)('git', args, { cwd: repository });
  await git('init', '-b', 'main');
  await writeFile(join(repository, 'hello.txt'), 'before\n');
  await git('add', 'hello.txt');
  await git(
    '-c',
    'user.name=Acceptance',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-m',
    'initial'
  );
  await git('branch', 'feature');
  await writeFile(join(repository, 'hello.txt'), 'after\n');
  await writeFile(join(repository, 'new-code.ts'), 'export const answer = 42;\n');
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `folder_${randomBytes(6).toString('hex')}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'folder-browser',
        state: async () => 'available',
        current: async () => ({ keyId: 'folder-browser', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => repository
      }
    }
  );
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  const auth = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(auth.status(), 200);
  const post = async (path, data) => {
    const response = await context.request.post(origin + path, { headers: { origin }, data });
    assert.equal(response.ok(), true, await response.text());
    return response.json();
  };
  const { selection } = await post('/api/v1/projects/local-folder/choose', {});
  const { project } = await post('/api/v1/projects/local-folder/create', {
    name: '分支选择验收',
    description: '',
    commandKey: 'branch-picker-project',
    selectionToken: selection.token
  });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  await page.goto(`${origin}/session?project=${project.id}`, { waitUntil: 'networkidle' });
  const bar = page.locator('.sess-project-context:visible');
  const trigger = (name) => bar.getByRole('button', { name: `当前分支：${name}，切换分支` });
  await trigger('main').waitFor();
  assert.equal(await bar.getByText(/个变更|正在读取 Git/).count(), 0);
  assert.ok(!requests.includes(`/api/v1/projects/${project.id}/workspace`));
  await page.screenshot({ path: join(evidence, 'current-branch.png') });
  await trigger('main').click();
  const dialog = page.getByRole('dialog', { name: '切换分支' });
  await dialog.getByRole('button', { name: '切换到 feature', exact: true }).waitFor();
  assert.equal(
    await dialog
      .getByRole('button', { name: '切换到 main', exact: true })
      .getAttribute('aria-current'),
    'true'
  );
  await dialog.getByRole('textbox', { name: '搜索分支', exact: true }).fill('not-a-branch');
  assert.equal(await dialog.getByRole('button', { name: /创建并切换/ }).count(), 0);
  await dialog.getByRole('textbox', { name: '搜索分支', exact: true }).fill('');
  await page.screenshot({ path: join(evidence, 'branch-list.png') });
  await dialog.getByRole('button', { name: '切换到 feature', exact: true }).click();
  await trigger('feature').waitFor();
  assert.equal((await git('branch', '--show-current')).stdout.trim(), 'feature');
  assert.equal((await git('diff', '--', 'hello.txt')).stdout.includes('+after'), true);
  await page.reload({ waitUntil: 'networkidle' });
  await trigger('feature').waitFor();
  report.checks.push(
    'reads actual branch list, switches Git, preserves local edits and restores after reload'
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await trigger('feature').click();
  await dialog.getByRole('button', { name: '切换到 main', exact: true }).waitFor();
  assert.ok(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1
    )
  );
  await page.screenshot({ path: join(evidence, 'narrow-branches.png') });
  await dialog.getByRole('button', { name: '切换到 main', exact: true }).click();
  await trigger('main').waitFor();
  assert.equal((await git('branch', '--show-current')).stdout.trim(), 'main');
  report.checks.push('branch list and switching work at 390px');
  await rm(join(repository, '.git'), { recursive: true, force: true });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('region', { name: '项目概览' }).waitFor();
  assert.equal(await bar.getByRole('button', { name: /切换分支/ }).count(), 0);
  assert.equal(await bar.getByText(/正在读取 Git|Git 仓库/).count(), 0);
  await page.screenshot({ path: join(evidence, 'no-branches.png') });
  report.checks.push('folder without Git hides branch control and loading text');
  assert.deepEqual(errors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
