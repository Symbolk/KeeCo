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

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-project-overview-')));
const evidence = resolve('.local/project-overview-acceptance');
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
let host, browser, page;
try {
  const repository = join(root, '编程项目');
  let selectedDirectory = repository;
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
        chooseProjectDirectory: async () => selectedDirectory
      }
    }
  );
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  const auth = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    headers: { origin, 'x-keeco-local-bootstrap': '1' },
    data: {}
  });
  assert.equal(auth.status(), 200);
  const post = async (path, data) => {
    const response = await context.request.post(origin + path, { headers: { origin }, data });
    assert.equal(response.ok(), true, await response.text());
    return response.json();
  };
  const plain = (
    await post('/api/v1/projects', {
      name: '未关联的项目',
      description: '',
      commandKey: 'overview-plain'
    })
  ).project;
  const { selection } = await post('/api/v1/projects/local-folder/choose', {});
  const linked = (
    await post('/api/v1/projects/local-folder/create', {
      name: '关联文件夹的项目',
      description: '',
      commandKey: 'overview-linked',
      selectionToken: selection.token
    })
  ).project;
  assert.equal(linked.localFolder.path, repository);
  page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  for (const project of [plain, linked]) {
    await page.goto(`${origin}/session?project=${project.id}`, { waitUntil: 'networkidle' });
    const overview = page.getByRole('region', { name: '项目概览' });
    await overview.getByRole('heading', { name: project.name, exact: true }).waitFor();
    await overview
      .getByRole('heading', {
        name: project.localFolder ? '已关联文件夹' : '未关联文件夹',
        exact: true
      })
      .waitFor();
    for (const name of ['项目目标', '继续工作', '项目记忆', '最近资料']) {
      assert.equal(await overview.getByRole('heading', { name, exact: true }).count(), 0);
    }
    const bar = page.locator('.sess-project-context:visible');
    if (project.localFolder) {
      await overview.getByText(repository, { exact: true }).waitFor();
      await bar.getByText('当前设备', { exact: true }).waitFor();
      const status = await context.request.get(`${origin}/api/v1/projects/${project.id}/workspace`);
      report.gitStatus = { status: status.status(), body: await status.json() };
      await bar.getByRole('button', { name: /当前分支：main/ }).waitFor();
    } else {
      await bar.getByText('当前设备', { exact: true }).waitFor();
      assert.equal(await bar.locator('.sess-project-git-summary').count(), 0);
    }
    await page.screenshot({
      path: join(evidence, project.localFolder ? 'linked.png' : 'unlinked.png')
    });
    await page.reload({ waitUntil: 'networkidle' });
    await overview
      .getByRole('heading', {
        name: project.localFolder ? '已关联文件夹' : '未关联文件夹',
        exact: true
      })
      .waitFor();
    report.checks.push(`${project.name}: authoritative folder state and reload`);
  }
  await page
    .getByRole('region', { name: '项目概览' })
    .getByRole('button', { name: '浏览文件', exact: true })
    .click();
  const tree = page.getByRole('tree', { name: '项目文件' });
  await tree.getByRole('treeitem', { name: 'hello.txt' }).click();
  await page.waitForFunction(() =>
    [...globalThis.document.querySelectorAll('.workspace-file-editor .view-lines')].some(
      (element) => element.textContent?.includes('after')
    )
  );
  report.checks.push('browse files opens the real associated directory and reads its content');
  await page.goto(`${origin}/session?project=${linked.id}`, { waitUntil: 'networkidle' });
  const firstFolder = join(root, 'first-folder');
  const secondFolder = join(root, 'second-folder');
  await mkdir(firstFolder);
  await mkdir(secondFolder);
  await writeFile(join(firstFolder, 'marker.txt'), 'first directory');
  await writeFile(join(secondFolder, 'marker.txt'), 'second directory');
  await page.goto(`${origin}/session?project=${plain.id}`, { waitUntil: 'networkidle' });
  const overview = page.getByRole('region', { name: '项目概览' });
  for (const [folder, action, content] of [
    [firstFolder, '关联文件夹', 'first directory'],
    [secondFolder, '更换文件夹', 'second directory']
  ]) {
    selectedDirectory = folder;
    await overview.getByRole('button', { name: action, exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText(folder, { exact: true }).waitFor();
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await overview.getByText(folder, { exact: true }).waitFor();
    const read = await context.request.get(
      `${origin}/api/v1/projects/${plain.id}/files/entry?path=marker.txt`
    );
    assert.equal((await read.json()).text, content);
    await page.reload({ waitUntil: 'networkidle' });
    await overview.getByText(folder, { exact: true }).waitFor();
    report.checks.push(`${action}: host selection, explicit save, live file routing and reload`);
  }
  await overview.getByRole('button', { name: '取消关联', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认', exact: true }).click();
  await overview.getByRole('heading', { name: '未关联文件夹', exact: true }).waitFor();
  const detached = await context.request.get(
    `${origin}/api/v1/projects/${plain.id}/files/entry?path=marker.txt`
  );
  assert.equal(detached.status(), 404);
  assert.equal(
    await (await import('node:fs/promises')).readFile(join(secondFolder, 'marker.txt'), 'utf8'),
    'second directory'
  );
  await page.reload({ waitUntil: 'networkidle' });
  await overview.getByRole('heading', { name: '未关联文件夹', exact: true }).waitFor();
  report.checks.push('unlink persists, stops directory routing and leaves physical files intact');
  await page.screenshot({ path: join(evidence, 'unlinked-after-save.png') });
  await page.goto(`${origin}/session?project=${linked.id}`, { waitUntil: 'networkidle' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('heading', { name: '已关联文件夹', exact: true }).waitFor();
  assert.ok(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1
    )
  );
  await page.screenshot({ path: join(evidence, 'narrow.png') });
  report.checks.push('long folder path wraps without horizontal page overflow');
  assert.deepEqual(errors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error);
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  if (page)
    report.pageText = await page
      .locator('body')
      .innerText()
      .catch(() => 'unavailable');
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
