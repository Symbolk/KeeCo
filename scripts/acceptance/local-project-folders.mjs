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
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-folder-browser-')));
const evidence = resolve('.local/local-project-folders-acceptance');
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
  browser = await chromium.launch({ headless: true });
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
  const me = await (await context.request.get(`${origin}/api/v1/me`)).json();
  const page = await context.newPage();
  await page.goto(origin, { waitUntil: 'networkidle' });
  const bar = page.locator('.sess-project-context:visible');
  const composer = page.locator('.agent-input-composer:visible');
  const homePlaceholder = await composer.locator('textarea').getAttribute('placeholder');
  await composer.getByRole('button', { name: '任务方式：执行' }).click();
  await page.getByRole('menuitemradio', { name: /计划/ }).click();
  await composer.getByRole('button', { name: '任务方式：计划' }).waitFor();
  await page.reload({ waitUntil: 'networkidle' });
  await composer.getByRole('button', { name: '任务方式：计划' }).waitFor();
  report.checks.push('shared task mode menu persists the next input intent across reload');
  await composer.locator('textarea').fill('保留首页草稿和所选项目');
  const homeBarBox = await bar.boundingBox();
  const homeInputBox = await composer.locator('.agent-home-composer').boundingBox();
  report.homeLayout = { bar: homeBarBox, input: homeInputBox };
  await page.screenshot({ path: join(evidence, 'home-composer.png') });
  assert.ok(
    homeBarBox && homeInputBox && homeInputBox.y - homeBarBox.y <= 42,
    'home project strip must remain compact'
  );
  await bar.getByRole('button', { name: '新建项目', exact: true }).click();
  await page.getByRole('button', { name: '从本地文件夹创建', exact: true }).click();
  await page.getByText(repository, { exact: true }).waitFor();
  await page.getByRole('textbox', { name: '项目名称', exact: true }).waitFor();
  assert.equal(
    await page.getByRole('textbox', { name: '项目名称', exact: true }).inputValue(),
    '编程项目'
  );
  await page.screenshot({ path: join(evidence, 'create-folder.png') });
  await page.getByRole('button', { name: '创建并使用', exact: true }).click();
  await page.waitForURL(/project=/);
  const id = new URL(page.url()).searchParams.get('project');
  assert.ok(id);
  assert.equal(await composer.locator('textarea').inputValue(), '保留首页草稿和所选项目');
  report.checks.push('home uses shared composer and transfers its draft when creating a project');
  await bar.getByText('当前设备', { exact: true }).waitFor();
  await bar.getByRole('button', { name: /main.*2 个变更/ }).waitFor();
  report.checks.push(
    'composer folder creation, native-name default, server identity and Git status'
  );
  const diffResponse = page.waitForResponse(
    (response) => response.url().includes('/workspace/diff') && response.status() === 200
  );
  await bar.getByRole('button', { name: /main.*2 个变更/ }).click();
  assert.ok((await (await diffResponse).json()).patch.includes('+after'));
  await page.locator('.workspace-git').waitFor();
  await page.getByText('hello.txt', { exact: true }).first().waitFor();
  await page.getByRole('table', { name: '内联差异' }).waitFor();
  await page.getByRole('button', { name: '并排查看' }).click();
  await page.getByRole('table', { name: '并排差异' }).waitFor();
  await page.screenshot({ path: join(evidence, 'project-git.png') });
  report.checks.push('shared Git panel displays actual repository changes');
  await page.getByRole('button', { name: /new-code.ts/ }).click();
  await page.getByText('export const answer = 42;', { exact: false }).waitFor();
  await page.screenshot({ path: join(evidence, 'untracked-diff.png') });
  report.checks.push('untracked file comparison and inline/split diff render real source');
  await page.goto(`${origin}/session?project=${encodeURIComponent(id)}&tab=files`, {
    waitUntil: 'networkidle'
  });
  const tree = page.getByRole('tree', { name: '项目文件' });
  await tree.getByRole('treeitem', { name: 'hello.txt' }).click();
  await tree.press('Space');
  await page.locator('.workspace-file-editor:visible .monaco-editor').waitFor();
  await page.locator('[data-preview="true"] [role="tab"]').waitFor();
  await tree.getByRole('treeitem', { name: 'new-code.ts' }).click();
  await tree.press('Space');
  await page.getByRole('tab', { name: 'new-code.ts', exact: true }).waitFor();
  assert.equal(await page.getByRole('tab', { name: 'hello.txt', exact: true }).count(), 0);
  await page.getByRole('tab', { name: 'new-code.ts', exact: true }).dblclick();
  assert.equal(await page.locator('[data-preview="true"] [role="tab"]').count(), 0);
  await tree.getByRole('treeitem', { name: 'hello.txt' }).click();
  await tree.press('Space');
  await page.getByRole('tab', { name: 'hello.txt', exact: true }).waitFor();
  assert.equal(await page.getByRole('tab', { name: 'new-code.ts', exact: true }).count(), 1);
  await page.waitForFunction(() =>
    [...globalThis.document.querySelectorAll('.workspace-file-editor .view-lines')].some(
      (element) => element.textContent?.includes('after')
    )
  );
  const splitBarBox = await bar.boundingBox();
  const splitInputBox = await composer.locator('.agent-home-composer').boundingBox();
  assert.ok(
    splitBarBox && splitInputBox && splitInputBox.y - splitBarBox.y <= 42,
    'split workspace project strip stays one compact row'
  );
  await page.screenshot({ path: join(evidence, 'file-preview-tabs.png') });
  report.checks.push('file preview replaces a clean preview while double-clicked tabs stay open');
  const sessionId = newEntityId();
  await host.runtime.context.personalLocalSessions.store.createSession({
    sessionId,
    tenantId: me.tenantId,
    workspaceId: 'default',
    ownerType: 'human',
    ownerId: me.id,
    title: '编程会话',
    now: new Date(),
    management: { commandKey: 'folder-browser-session', projectId: id }
  });
  await page.goto(`${origin}/session/${sessionId}`, { waitUntil: 'domcontentloaded' });
  await bar.getByRole('button', { name: '新建项目', exact: true }).waitFor();
  await bar.getByRole('button', { name: '选择项目', exact: true }).waitFor();
  await composer.getByRole('button', { name: '任务方式：执行' }).click();
  await page.getByRole('menuitemradio', { name: /问答/ }).click();
  await composer.getByRole('button', { name: '任务方式：问答' }).waitFor();
  await bar.getByText('当前设备', { exact: true }).waitFor();
  const buttonBox = await bar.getByRole('button', { name: '新建项目', exact: true }).boundingBox();
  const inputBox = await page
    .locator('.agent-input-composer:visible .agent-home-composer')
    .boundingBox();
  assert.ok(
    buttonBox && inputBox && buttonBox.y + buttonBox.height <= inputBox.y + 2,
    'project action must not be hidden beneath composer'
  );
  const sessionBarBox = await bar.boundingBox();
  report.sessionLayout = { bar: sessionBarBox, input: inputBox };
  assert.ok(
    sessionBarBox && inputBox && inputBox.y - sessionBarBox.y <= 42,
    'session project strip must remain compact'
  );
  assert.equal(await composer.locator('textarea').getAttribute('placeholder'), homePlaceholder);
  assert.ok(
    inputBox && homeInputBox && Math.abs(inputBox.width - homeInputBox.width) <= 1,
    'home and session composer widths must match'
  );
  await page.screenshot({ path: join(evidence, 'existing-session.png') });
  report.checks.push('existing session retains unobscured project selector and create button');
  await page.setViewportSize({ width: 390, height: 844 });
  await bar.getByRole('button', { name: '新建项目', exact: true }).waitFor();
  await page.waitForFunction(
    () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1
  );
  await page.screenshot({ path: join(evidence, 'mobile-session.png') });
  assert.ok(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1
    )
  );
  report.checks.push('narrow shared session layout has no horizontal overflow');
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
