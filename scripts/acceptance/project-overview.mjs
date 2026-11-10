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
  for (const project of [plain, linked]) {
    await page.goto(`${origin}/session?project=${project.id}`, { waitUntil: 'networkidle' });
    if (project === plain) {
      const skip = page.getByRole('button', { name: /先看看工作台/ });
      await skip.click();
      await skip.waitFor({ state: 'hidden' });
    }
    const overview = page.getByRole('region', { name: '项目概览' });
    await overview.getByRole('heading', { name: project.name, exact: true }).waitFor();
    await overview
      .getByText(project.localFolder ? repository : '未关联文件夹', { exact: true })
      .waitFor();
    assert.equal(await overview.getByRole('tablist').count(), 0);
    await overview.getByRole('button', { name: '项目设置', exact: true }).waitFor();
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
      .getByText(project.localFolder ? repository : '未关联文件夹', { exact: true })
      .waitFor();
    assert.equal(await overview.getByRole('tablist').count(), 0);
    await overview.getByRole('button', { name: '项目设置', exact: true }).waitFor();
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
  await page.goto(origin + '/session?project=' + linked.id, { waitUntil: 'networkidle' });
  await overview.getByRole('link', { name: /项目讨论 5/ }).waitFor();
  assert.equal(await overview.getByRole('link').count(), 4);
  await overview.getByRole('button', { name: '查看全部会话', exact: true }).click();
  const search = overview.getByRole('textbox', { name: '搜索项目会话' });
  await search.fill('项目讨论 2');
  assert.equal(await overview.getByRole('link').count(), 1);
  await overview.getByRole('button', { name: '项目概览', exact: true }).click();
  assert.equal(
    await overview
      .getByRole('button', { name: '查看全部会话', exact: true })
      .evaluate((el) => el === document.activeElement),
    true
  );
  await overview.getByRole('button', { name: '查看全部会话', exact: true }).click();
  assert.equal(await search.inputValue(), '项目讨论 2');
  await overview.getByRole('link', { name: /项目讨论 2/ }).click();
  await page.waitForURL('**/session/' + sessionIds[2]);
  await page.goBack();
  await overview.getByRole('button', { name: '项目概览', exact: true }).click();
  const input = page.getByRole('textbox', { name: '消息输入' });
  await input.fill('项目卡片验收草稿，不发送');
  await overview.getByRole('button', { name: '项目设置', exact: true }).focus();
  await page.keyboard.press('Enter');
  await overview.getByRole('button', { name: '添加项目说明', exact: true }).waitFor();
  await overview.getByRole('button', { name: '项目概览', exact: true }).click();
  assert.equal(await input.inputValue(), '项目卡片验收草稿，不发送');
  assert.equal(
    await overview
      .getByRole('button', { name: '项目设置', exact: true })
      .evaluate((el) => el === document.activeElement),
    true
  );
  report.checks.push(
    'recent four sessions, full-list search, real session navigation, keyboard card entry, focus restoration and composer draft preservation'
  );
  await page.screenshot({ path: join(evidence, 'cards-desktop.png') });
  await page.goto(origin + '/settings', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '暗色', exact: true }).click();
  await page.goto(origin + '/session?project=' + linked.id, { waitUntil: 'networkidle' });
  await overview.getByRole('link', { name: /项目讨论 5/ }).waitFor();
  await page.screenshot({ path: join(evidence, 'cards-dark.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await overview.getByText(repository, { exact: true }).waitFor();
  assert.ok(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1
    )
  );
  await page.screenshot({ path: join(evidence, 'narrow.png') });
  report.checks.push('long folder path wraps without horizontal page overflow');
  for (const name of ['记忆', '收藏夹', '项目设置']) {
    const entry = overview.getByRole('button', { name, exact: true });
    await entry.scrollIntoViewIfNeeded();
    await entry.click();
    if (name === '记忆') {
      await overview.getByRole('heading', { name: '项目记忆', exact: true }).waitFor();
      await overview.getByRole('button', { name: '编辑记忆', exact: true }).waitFor();
    } else if (name === '收藏夹') {
      await overview.getByRole('textbox', { name: '搜索收藏夹', exact: true }).waitFor();
    } else {
      await overview.getByRole('button', { name: '添加项目说明', exact: true }).waitFor();
    }
    await overview.getByRole('button', { name: '项目概览', exact: true }).click();
    assert.equal(await entry.evaluate((el) => el === document.activeElement), true);
    assert.equal(await input.inputValue(), '项目卡片验收草稿，不发送');
  }
  await page.screenshot({ path: join(evidence, 'narrow-shortcuts.png') });
  report.checks.push(
    'dark theme and 390px card entry to memory, highlights and settings; return focus and draft preserved'
  );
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
