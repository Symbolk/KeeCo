// Real project persistence in disposable SQLite; no model calls or model substitutes.
// The native directory chooser is a controlled host port over real temporary directories.
/* global document, innerWidth, innerHeight, localStorage, window, StorageEvent */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-create-project-')));
const evidence = resolve(process.argv[2] || '.local/create-project-dialog');
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  nativeChooser: 'controlled host port; OS picker not exercised',
  checks: [],
  pageErrors: []
};
let host, browser;
try {
  await mkdir(evidence, { recursive: true });
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  const firstFolder = join(root, '第一份项目');
  const secondFolder = join(root, '第二份项目');
  await mkdir(firstFolder);
  await mkdir(secondFolder);
  let nextFolder = firstFolder;
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `create_project_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'create-project-acceptance',
        state: async () => 'available',
        current: async () => ({ keyId: 'create-project-acceptance', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => nextFolder
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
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
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  await page.goto(`${origin}/session`, { waitUntil: 'networkidle' });
  const dialog = page.getByRole('dialog', { name: '创建项目', exact: true });
  const name = dialog.getByRole('textbox', { name: '项目名称', exact: true });
  const open = async () => {
    await page.getByRole('button', { name: '选择项目', exact: true }).click();
    await page
      .locator('.sess-project-picker')
      .getByRole('button', { name: '新建项目', exact: true })
      .click();
    await dialog.waitFor();
    await name.waitFor();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('placeholder') === '项目名称'
    );
    await page.locator('.ant-modal:not(.ant-zoom-appear):not(.ant-zoom-enter)').waitFor();
  };
  const catalog = async () => {
    const response = await context.request.get(`${origin}/api/v1/projects`);
    assert.equal(response.status(), 200);
    return response.json();
  };
  await open();
  assert.equal(await dialog.locator('details').getAttribute('open'), null);
  assert.equal(await dialog.getByRole('button', { name: '创建并使用' }).isEnabled(), false);
  await name.fill('键盘创建项目');
  const appearancePicker = page.locator('.sess-project-appearance-picker:visible');
  await dialog.getByRole('button', { name: '选择项目图标和颜色' }).click();
  await appearancePicker.getByRole('button', { name: '紫色', exact: true }).click();
  await page.screenshot({ path: join(evidence, 'icon-picker.png'), animations: 'disabled' });
  await appearancePicker.getByRole('textbox', { name: '搜索图标或表情' }).fill('rocket');
  await appearancePicker.getByRole('button', { name: '火箭', exact: true }).focus();
  await appearancePicker.getByRole('button', { name: '火箭', exact: true }).press('Enter');
  await page.screenshot({ path: join(evidence, 'desktop.png'), animations: 'disabled' });
  await name.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  let projects = (await catalog()).projects;
  assert.equal(projects.length, 1);
  assert.equal(projects[0].name, '键盘创建项目');
  assert.equal(projects[0].localFolder, undefined);
  assert.deepEqual(projects[0].appearance, { kind: 'icon', value: 'rocket', color: 'purple' });
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal((await catalog()).projects[0].id, projects[0].id);
  await page
    .locator('.sess-project-trigger [data-project-symbol="rocket"][data-project-color="purple"]')
    .waitFor();
  await page
    .locator('.sess-project-tree-name [data-project-symbol="rocket"][data-project-color="purple"]')
    .waitFor();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  const edit = page.getByRole('dialog', { name: '编辑项目', exact: true });
  await edit.getByRole('button', { name: '选择项目图标和颜色' }).click();
  await appearancePicker.getByRole('tab', { name: '表情符号', exact: true }).click();
  await appearancePicker.getByRole('button', { name: '植物', exact: true }).click();
  await edit.getByRole('button', { name: '保存', exact: true }).click();
  await edit.waitFor({ state: 'hidden' });
  assert.deepEqual((await catalog()).projects[0].appearance, {
    kind: 'emoji',
    value: '🌱',
    color: 'purple'
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.sess-project-trigger [data-project-symbol="🌱"]').waitFor();
  report.checks.push(
    'Icon and color persist, appear in navigation, and can be edited to an emoji with reload continuity'
  );
  report.checks.push('Name-only keyboard creation persists with the same backend ID after reload');

  await open();
  await dialog.getByRole('button', { name: '选择项目图标和颜色' }).click();
  await appearancePicker.getByRole('button', { name: '蓝色', exact: true }).click();
  await appearancePicker.getByRole('button', { name: '代码', exact: true }).click();
  await dialog.getByRole('button', { name: '选择文件夹', exact: true }).click();
  await dialog.getByText(firstFolder, { exact: true }).waitFor();
  assert.equal(await name.inputValue(), '第一份项目');
  nextFolder = secondFolder;
  await dialog.getByRole('button', { name: '更换文件夹' }).click();
  await dialog.getByText(secondFolder, { exact: true }).waitFor();
  assert.equal(await name.inputValue(), '第二份项目');
  await name.fill('自定项目名称');
  nextFolder = firstFolder;
  await dialog.getByRole('button', { name: '更换文件夹' }).click();
  await dialog.getByText(firstFolder, { exact: true }).waitFor();
  assert.equal(await name.inputValue(), '自定项目名称');
  nextFolder = null;
  await dialog.getByRole('button', { name: '更换文件夹' }).click();
  await dialog.getByRole('button', { name: '更换文件夹' }).waitFor();
  assert.equal(await dialog.getByText(firstFolder, { exact: true }).count(), 1);
  const summary = dialog.locator('summary');
  await summary.focus();
  await summary.press('Enter');
  const description = dialog.getByRole('textbox', { name: '项目说明（可选）' });
  await description.fill('折叠后保留的项目说明');
  await summary.press('Enter');
  await summary.press('Enter');
  assert.equal(await description.inputValue(), '折叠后保留的项目说明');
  await summary.press('Enter');
  report.checks.push(
    'Folder replacement follows automatic names, keeps manual names and canceled selections; description survives collapse'
  );

  let attempts = [];
  await page.route('**/api/v1/projects/local-folder/create', async (route) => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: '隔离验收：保存暂不可用' })
      });
    } else await route.continue();
  });
  await dialog.getByRole('button', { name: '创建并使用' }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await name.inputValue(), '自定项目名称');
  assert.equal(await dialog.getByText(firstFolder, { exact: true }).count(), 1);
  for (const width of [390, 320]) {
    report.lastStep = `layout-${width}`;
    await page.setViewportSize({ width, height: 844 });
    await page.waitForFunction(() => {
      const box = document.querySelector('[role="dialog"]')?.getBoundingClientRect();
      return box && box.x >= 0 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1;
    });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true
    );
    await page.screenshot({ path: join(evidence, `narrow-${width}.png`) });
    await dialog.getByRole('button', { name: '选择项目图标和颜色' }).click();
    const pickerBox = await appearancePicker.boundingBox();
    assert.ok(pickerBox && pickerBox.x >= 0 && pickerBox.x + pickerBox.width <= width + 1);
    await appearancePicker.getByRole('textbox', { name: '搜索图标或表情' }).press('Escape');
    await appearancePicker.waitFor({ state: 'hidden' });
    assert.equal(await dialog.isVisible(), true);
    assert.equal(await name.inputValue(), '自定项目名称');
  }
  await dialog.getByRole('button', { name: '创建并使用' }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  projects = (await catalog()).projects;
  assert.equal(projects.length, 2);
  const created = projects.find((project) => project.name === '自定项目名称');
  assert.equal(created.description, '折叠后保留的项目说明');
  assert.equal(created.localFolder.path, firstFolder);
  assert.deepEqual(created.appearance, { kind: 'icon', value: 'code', color: 'blue' });
  report.checks.push(
    'Failed submission preserves folder and draft; retry creates one persisted project with the same command key; 390/320px fit'
  );

  await page.setViewportSize({ width: 1440, height: 1000 });
  await open();
  await name.fill('取消的草稿');
  await name.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await catalog()).projects.length, 2);
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === '选择项目'
  );
  await open();
  assert.equal(await name.inputValue(), '');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === '选择项目'
  );
  report.checks.push(
    'Escape and Cancel do not create projects; focus returns to the picker and reopening starts a fresh draft'
  );
  await open();
  await page.evaluate(() => {
    localStorage.setItem('tlaic.app.themeMode', 'dark');
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'tlaic.app.themeMode', newValue: 'dark' })
    );
  });
  await dialog.getByRole('button', { name: '选择项目图标和颜色' }).click();
  await appearancePicker.getByRole('button', { name: '绿色', exact: true }).click();
  await page.screenshot({ path: join(evidence, 'icon-picker-dark.png'), animations: 'disabled' });
  await appearancePicker.getByRole('textbox', { name: '搜索图标或表情' }).press('Escape');
  await appearancePicker.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 320, height: 844 });
  await dialog.getByRole('button', { name: '选择项目图标和颜色' }).click();
  await appearancePicker.getByRole('button', { name: '绿色', exact: true }).click();
  await page.screenshot({
    path: join(evidence, 'icon-picker-narrow-dark.png'),
    animations: 'disabled'
  });
  const compactPicker = await appearancePicker.boundingBox();
  assert.ok(compactPicker && compactPicker.x >= 0 && compactPicker.x + compactPicker.width <= 321);
  assert.equal(
    await appearancePicker.getByRole('button', { name: '绿色' }).getAttribute('aria-pressed'),
    'true'
  );
  await appearancePicker.getByRole('button', { name: '恢复默认图标' }).click();
  await dialog.locator('[data-project-symbol="folder"][data-project-color="default"]').waitFor();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  report.checks.push(
    'Keyboard icon selection, dark desktop/320px picker and reset-to-default remain usable'
  );
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error);
  const failedPage = browser?.contexts()[0]?.pages()[0];
  if (failedPage) {
    await failedPage.screenshot({ path: join(evidence, 'failure.png') });
    report.failureLayout = await failedPage.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      dialogs: [...document.querySelectorAll('[role="dialog"]')].map((element) => ({
        text: element.textContent,
        box: element.getBoundingClientRect().toJSON()
      }))
    }));
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
