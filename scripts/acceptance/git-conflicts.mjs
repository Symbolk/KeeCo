/** Current workspace UI + isolated SQLite. Native chooser is an explicit test port. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile, readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-conflict-browser-')));
const evidence = resolve('.local/git-conflict-acceptance');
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
  await git('config', 'user.name', 'Acceptance');
  await git('config', 'user.email', 'test@example.invalid');
  await writeFile(join(repository, 'hello.ts'), 'export const greeting = "base";\n');
  await git('add', 'hello.ts');
  await git('commit', '-qm', 'base');
  await git('checkout', '-b', 'incoming');
  await writeFile(join(repository, 'hello.ts'), 'export const greeting = "incoming";\n');
  await git('commit', '-qam', 'incoming');
  await git('checkout', 'main');
  await writeFile(join(repository, 'hello.ts'), 'export const greeting = "current";\n');
  await git('commit', '-qam', 'current');
  await assert.rejects(git('merge', 'incoming'));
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
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  report.navigations = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) report.navigations.push(frame.url());
  });
  const errors = [];
  const httpErrors = [];
  page.on('response', (response) => {
    if (response.status() >= 500)
      httpErrors.push({ url: response.url(), status: response.status() });
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '选择项目', exact: true }).click();
  await page
    .locator('.sess-project-picker:visible')
    .getByRole('button', { name: '新建项目', exact: true })
    .click();
  await page.getByRole('button', { name: '从本地文件夹创建', exact: true }).click();
  await page.getByText(repository, { exact: true }).waitFor();
  await page.getByRole('button', { name: '创建并使用', exact: true }).click();
  await page.waitForURL(/project=/);
  const onboarding = page.getByRole('dialog', { name: '先选一个模型' });
  if (await onboarding.isVisible()) await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '浏览项目文件', exact: true }).click();
  const tree = page
    .locator('.sess-tabs .file-navigation-rail')
    .getByRole('tree', { name: '项目文件' });
  await tree.getByText('hello.ts', { exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '源代码管理', exact: true }).click();
  const conflict = page.getByRole('region', { name: '处理文件冲突', exact: true });
  await conflict.getByText('已保存结果', { exact: true }).waitFor();
  await conflict.locator('.monaco-editor').first().waitFor();
  assert.equal(
    await page.getByRole('treeitem', { name: '待解决: hello.ts', exact: true }).count(),
    1
  );
  assert.equal(
    await page.getByRole('treeitem', { name: '已暂存: hello.ts', exact: true }).count(),
    0
  );
  assert.equal(
    await page.getByRole('button', { name: '暂存文件：hello.ts', exact: true }).count(),
    0
  );
  assert.equal(
    await conflict.getByRole('button', { name: '标记解决并暂存', exact: true }).isDisabled(),
    true
  );
  await conflict.getByRole('tab', { name: '共同基础', exact: true }).click();
  await conflict
    .getByRole('region', { name: '共同基础', exact: true })
    .locator('.monaco-editor')
    .waitFor();
  await conflict.getByRole('tab', { name: '双方对照', exact: true }).click();
  await page.screenshot({ path: join(evidence, 'conflict-versions.png') });
  await conflict.getByRole('tab', { name: '当前侧', exact: true }).click();
  report.checks.push(
    'Real unmerged index opens one conflict group with base/current/incoming/saved versions and marker guard'
  );
  await conflict.getByRole('button', { name: '编辑结果', exact: true }).click();
  const editor = page.locator('.workspace-file-editor:visible .monaco-editor');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('export const greeting = "resolved";');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.waitForFunction(
    () => !globalThis.document.querySelector('[data-tab-key][data-dirty="true"]')
  );
  assert.equal(
    await readFile(join(repository, 'hello.ts'), 'utf8'),
    'export const greeting = "resolved";'
  );
  await page.getByRole('tab', { name: '源代码管理', exact: true }).click();
  await conflict.getByRole('button', { name: '重新读取', exact: true }).click();
  await page.waitForFunction(() => {
    const button = [...globalThis.document.querySelectorAll('button')].find(
      (node) => node.textContent === '标记解决并暂存'
    );
    return button && !button.disabled;
  });
  assert.equal(
    await page
      .getByRole('navigation', { name: '会话历史' })
      .getByRole('link', { name: '新会话', exact: true })
      .isVisible(),
    true
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await conflict.getByText('已保存结果', { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth
    ),
    true
  );
  await page.screenshot({ path: join(evidence, 'conflict-mobile.png') });
  await page.setViewportSize({ width: 1512, height: 982 });
  await conflict
    .getByRole('region', { name: '已保存结果', exact: true })
    .locator('.monaco-editor')
    .getByText('export const greeting = "resolved";', { exact: false })
    .waitFor();
  await page.screenshot({
    path: join(evidence, 'conflict-saved-result.png'),
    animations: 'disabled'
  });
  report.checks.push(
    'Existing file editor saves the working result; refresh retains the conflict sources, mobile retains source switching and result preview, global navigation stays unchanged'
  );
  await conflict.getByRole('button', { name: '标记解决并暂存', exact: true }).click();
  await page.getByRole('treeitem', { name: '已暂存: hello.ts', exact: true }).waitFor();
  assert.equal((await git('ls-files', '--unmerged')).stdout, '');
  assert.equal((await git('show', ':hello.ts')).stdout, 'export const greeting = "resolved";');
  assert.equal((await git('rev-parse', '--verify', 'MERGE_HEAD')).stdout.trim().length, 40);
  report.checks.push(
    'Explicit resolution stages only the saved result and honestly leaves merge continuation pending'
  );
  const operation = page.getByRole('region', { name: '进行中的 Git 操作' });
  await operation.getByRole('button', { name: '继续合并', exact: true }).click();
  const continueDialog = page.getByRole('dialog', { name: '继续合并', exact: true });
  await continueDialog.getByText('hello.ts', { exact: true }).waitFor();
  await continueDialog.getByRole('button', { name: '确认继续操作', exact: true }).click();
  await page.getByText('当前 Git 操作已完成。', { exact: true }).waitFor();
  await assert.rejects(git('rev-parse', '--verify', 'MERGE_HEAD'));
  assert.equal((await git('show', 'HEAD:hello.ts')).stdout, 'export const greeting = "resolved";');
  report.checks.push(
    'Shared Git operation panel continues the reviewed merge using the confirmed committer and verifies completion'
  );
  await git('reset', '--hard', 'HEAD~1');
  await assert.rejects(git('merge', 'incoming'));
  await page.getByRole('button', { name: '刷新 Git', exact: true }).click();
  await operation.getByRole('button', { name: '取消合并…', exact: true }).click();
  const abortDialog = page.getByRole('dialog', { name: '取消合并', exact: true });
  await abortDialog.getByText('hello.ts', { exact: true }).waitFor();
  assert.equal(
    await abortDialog.getByRole('button', { name: '确认取消操作', exact: true }).isDisabled(),
    true
  );
  await page.screenshot({ path: join(evidence, 'operation-abort-review.png') });
  await abortDialog.getByRole('checkbox').check();
  await abortDialog.getByRole('button', { name: '确认取消操作', exact: true }).click();
  await page.getByText('已取消当前 Git 操作。', { exact: true }).waitFor();
  assert.equal(
    await readFile(join(repository, 'hello.ts'), 'utf8'),
    'export const greeting = "current";\n'
  );
  await assert.rejects(git('rev-parse', '--verify', 'MERGE_HEAD'));
  report.checks.push(
    'Abort reviews affected files and requires explicit loss acknowledgement before restoring native Git state'
  );
  await page.getByText('工作区干净', { exact: true }).waitFor();
  await page.waitForLoadState('networkidle');
  assert.deepEqual(errors, []);
  assert.deepEqual(httpErrors, []);
  const projectId = new URL(page.url()).searchParams.get('project');
  // Stop UI polling, then drain the serialized project Git reads before closing the host.
  await page.goto('about:blank');
  const drained = await context.request.get(
    `${origin}/api/v1/projects/${projectId}/workspace/index`
  );
  assert.equal(drained.status(), 200);
  report.finishedAt = Date.now();
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  const failedPage = browser?.contexts()[0]?.pages()[0];
  if (failedPage && (await failedPage.locator('button').filter({ hasText: '创建并使用' }).count()))
    report.buttonDebug = {
      roleCount: await failedPage.getByRole('button', { name: '创建并使用', exact: true }).count(),
      hiddenRoleCount: await failedPage
        .getByRole('button', { name: '创建并使用', exact: true, includeHidden: true })
        .count(),
      snapshot: await failedPage
        .locator('button')
        .filter({ hasText: '创建并使用' })
        .ariaSnapshot()
        .catch(() => ''),
      html: await failedPage
        .locator('button')
        .filter({ hasText: '创建并使用' })
        .evaluate((element) => element.outerHTML)
        .catch(() => '')
    };
  if (failedPage)
    report.uiFailure = await failedPage
      .evaluate(() => ({
        buttons: [...globalThis.document.querySelectorAll('button')]
          .filter((element) => element.getBoundingClientRect().width > 0)
          .map((element) => ({
            text: element.textContent,
            label: element.getAttribute('aria-label'),
            hidden: element.closest('[aria-hidden="true"]')?.outerHTML.slice(0, 200),
            inert: element.closest('[inert]')?.outerHTML.slice(0, 200)
          })),
        dialogs: [...globalThis.document.querySelectorAll('[role="dialog"]')].map((element) => ({
          label: element.getAttribute('aria-label'),
          hidden: element.closest('[aria-hidden="true"]')?.outerHTML.slice(0, 200)
        }))
      }))
      .catch(() => null);
  if (failedPage)
    await failedPage.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
