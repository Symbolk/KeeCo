/* global document */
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
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-project-overview-')));
const evidence = resolve(
  process.env.PROJECT_OVERVIEW_EVIDENCE ?? '.local/project-overview-acceptance'
);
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
  pageErrors: [],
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
      dev: { ui: { upstream: process.env.PROJECT_OVERVIEW_UI_ORIGIN ?? 'http://127.0.0.1:5173' } },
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
  const errors = report.pageErrors;
  page.on('pageerror', (error) => errors.push(String(error)));
  const overview = page.getByRole('region', { name: '项目详情' });
  async function openSection(name) {
    await overview.getByRole('button', { name: '项目操作', exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  }
  for (const project of [plain, linked]) {
    await page.goto(`${origin}/session?project=${project.id}`, { waitUntil: 'networkidle' });
    const skip = page.getByRole('button', { name: /先看看工作台/ });
    if (await skip.isVisible()) await skip.click();
    await overview.getByRole('heading', { name: project.name, exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/projects');
    assert.equal(await overview.getByRole('tab', { name: '会话', exact: true }).count(), 1);
    assert.equal(await overview.getByRole('tab', { name: '记忆', exact: true }).count(), 1);
    assert.equal(await page.getByRole('textbox', { name: '消息输入' }).isVisible(), false);
    await openSection('项目设置');
    await overview
      .getByText(project.localFolder ? repository : '未关联文件夹', { exact: true })
      .waitFor();
    await page.reload({ waitUntil: 'networkidle' });
    await overview
      .getByText(project.localFolder ? repository : '未关联文件夹', { exact: true })
      .waitFor();
    report.checks.push(
      `${project.name}: legacy route, project details and authoritative folder state`
    );
  }
  await overview.getByRole('tab', { name: '文件', exact: true }).click();
  await overview.getByRole('button', { name: /hello.txt/ }).click();
  await overview.locator('pre').filter({ hasText: 'after' }).waitFor();
  report.checks.push('project files read the actual associated directory');
  const firstFolder = join(root, 'first-folder');
  const secondFolder = join(root, 'second-folder');
  await mkdir(firstFolder);
  await mkdir(secondFolder);
  await writeFile(join(firstFolder, 'marker.txt'), 'first directory');
  await writeFile(join(secondFolder, 'marker.txt'), 'second directory');
  await page.goto(`${origin}/session?project=${plain.id}`, { waitUntil: 'networkidle' });
  await openSection('项目设置');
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
  await overview.getByText('未关联文件夹', { exact: true }).waitFor();
  const detached = await context.request.get(
    `${origin}/api/v1/projects/${plain.id}/files/entry?path=marker.txt`
  );
  assert.equal(detached.status(), 404);
  assert.equal(
    await (await import('node:fs/promises')).readFile(join(secondFolder, 'marker.txt'), 'utf8'),
    'second directory'
  );
  await page.reload({ waitUntil: 'networkidle' });
  await overview.getByText('未关联文件夹', { exact: true }).waitFor();
  report.checks.push('unlink persists, stops directory routing and leaves physical files intact');
  await page.screenshot({ path: join(evidence, 'unlinked-after-save.png') });
  const me = await (await context.request.get(origin + '/api/v1/me')).json();
  const sessionIds = [];
  for (let index = 0; index < 6; index += 1) {
    const sessionId = newEntityId();
    sessionIds.push(sessionId);
    await host.runtime.context.personalLocalSessions.store.createSession({
      sessionId,
      tenantId: me.tenantId,
      workspaceId: 'default',
      ownerType: 'human',
      ownerId: me.id,
      title: '项目讨论 ' + index,
      now: new Date(Date.now() + index * 1000),
      management: { commandKey: 'project-card-session-' + index, projectId: linked.id }
    });
  }
  await page.goto(origin + '/projects', { waitUntil: 'networkidle' });
  const rail = page.getByRole('navigation', { name: '主导航' });
  const labels = await rail
    .getByRole('link')
    .evaluateAll((links) => links.map((link) => link.getAttribute('aria-label')));
  assert.equal(labels.indexOf('项目'), labels.indexOf('会话') + 1);
  await page.getByRole('link', { name: '关联文件夹的项目 的会话', exact: true }).click();
  await overview.getByRole('link', { name: /项目讨论 5/ }).waitFor();
  assert.equal(await overview.getByRole('link').count(), 6);
  const search = overview.getByRole('textbox', { name: '搜索项目会话' });
  await search.fill('项目讨论 2');
  assert.equal(await overview.getByRole('link').count(), 1);
  await overview.getByRole('tab', { name: '记忆', exact: true }).click();
  await overview.getByRole('heading', { name: '项目记忆', exact: true }).waitFor();
  await overview.getByRole('tab', { name: '会话', exact: true }).click();
  assert.equal(await search.inputValue(), '项目讨论 2');
  await overview.getByRole('link', { name: /项目讨论 2/ }).click();
  await page.waitForURL('**/session/' + sessionIds[2]);
  await page.goBack();
  await overview.getByRole('button', { name: '新建会话', exact: true }).click();
  await page.waitForURL('**/session?project=' + linked.id + '&compose=1');
  const input = page.getByRole('textbox', { name: '消息输入' });
  await input.fill('项目管理验收草稿，不发送');
  await page.goto(origin + '/projects', { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: '关联文件夹的项目 的会话', exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'projects-desktop.png') });
  report.checks.push(
    'project management below sessions, full session list, memory scope, search preservation and new conversation'
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth + 1)
  );
  await page.screenshot({ path: join(evidence, 'projects-narrow.png') });
  await page.getByRole('link', { name: '关联文件夹的项目 的会话', exact: true }).click();
  await openSection('项目设置');
  await overview.getByText(repository, { exact: true }).waitFor();
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth + 1)
  );
  await page.screenshot({ path: join(evidence, 'project-settings-narrow.png') });
  report.checks.push('390px project list and details remain usable without horizontal overflow');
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
