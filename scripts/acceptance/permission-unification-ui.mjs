// UI and real persistence only; no model calls or model substitutes.
/* global document, innerWidth */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const evidence = resolve(process.argv[2] ?? '.local/permission-unification-ui');
await mkdir(evidence, { recursive: true });
// Keep shutdown supervision outside the host event loop: a synchronous disposer
// must not prevent removal of this run's isolated database and attachments.
if (!process.env.KEECO_PERMISSION_UI_CHILD) {
  const child = fork(fileURLToPath(import.meta.url), process.argv.slice(2), {
    env: { ...process.env, KEECO_PERMISSION_UI_CHILD: '1' },
    stdio: ['inherit', 'inherit', 'inherit', 'ipc']
  });
  let finished, teardownTimer;
  child.on('message', (message) => {
    finished = message;
    teardownTimer = setTimeout(() => child.kill('SIGTERM'), 10000);
  });
  const outcome = await new Promise((done) =>
    child.once('exit', (code, signal) => done({ code, signal }))
  );
  clearTimeout(teardownTimer);
  if (!finished) throw new Error('UI acceptance exited before reporting its result');
  await rm(finished.root, { recursive: true, force: true });
  finished.report.cleaned = true;
  if (outcome.signal) finished.report.shutdownForced = outcome.signal;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(finished.report, null, 2));
  console.log(JSON.stringify(finished.report));
  process.exit(finished.report.passed ? 0 : 1);
}
const root = await mkdtemp(join(tmpdir(), 'keeco-permission-unification-ui-'));
let host, browser, page;
const report = { passed: false, cleaned: false, modelCalls: false, checks: [], pageErrors: [] };
try {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`,
    key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `permission_ui_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'permission-unification-ui',
        state: async () => 'available',
        current: async () => ({ keyId: 'permission-unification-ui', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const boot = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(boot.status(), 200);
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.equal(response.status(), 200, `${path}: ${await response.text()}`);
    return response.json();
  };
  await api('/api/v1/account/capability-authorizations?executorKey=builtin%3Aassistant');
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/authorizations');
  const area = page.locator('.capability-permissions');
  await area.getByRole('combobox', { name: '执行主体', exact: true }).waitFor();
  const search = area.getByRole('textbox', { name: '搜索系统能力' });
  await search.fill('files.read');
  const mode = area.getByRole('combobox', { name: '查看文件信息的授权方式', exact: true });
  await mode.waitFor();
  assert.equal(await mode.count(), 1);
  const choose = async (label) => {
    await mode.focus();
    await page.keyboard.press('Enter');
    await page.locator('.ant-select-dropdown:visible').getByText(label, { exact: true }).click();
    await page.waitForFunction(
      (label) => document.querySelector('.cap-permission-mode')?.textContent.includes(label),
      label
    );
  };
  await choose('持续允许');
  let saved = await api('/api/v1/account/capability-authorizations');
  assert.equal(saved.capabilities.find((c) => c.id === 'files.read').mode, 'allow');
  await page.reload();
  await area.getByRole('textbox', { name: '搜索系统能力' }).fill('files.read');
  await page.waitForFunction(() =>
    document.querySelector('.cap-permission-mode')?.textContent.includes('持续允许')
  );
  await choose('停用');
  saved = await api('/api/v1/account/capability-authorizations');
  assert.equal(saved.capabilities.find((c) => c.id === 'files.read').mode, 'deny');
  await choose('未设置');
  report.checks.push(
    'real grant, disable and unset writes; reload preserves saved authorization; keyboard opens selection'
  );
  await page.goto(origin + '/authorizations?executorKey=builtin%3Aassistant&capability=files.read');
  const details = page.getByRole('dialog');
  await details.waitFor();
  const detailMode = details.getByRole('combobox', { name: '查看文件信息的授权方式', exact: true });
  const chooseDetail = async (label, status = 200) => {
    // Wait for the modal's moving control to be actionable before opening it;
    // focusing during its enter animation races the modal's initial autofocus.
    await detailMode.click();
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/v1/account/capability-settings/mode') &&
          response.request().method() === 'POST'
      ),
      page.locator('.ant-select-dropdown:visible').getByText(label, { exact: true }).click()
    ]);
    assert.equal(response.status(), status);
    await page.locator('.ant-select-dropdown:visible').waitFor({ state: 'hidden' });
  };
  await chooseDetail('持续允许');
  await details.getByText('已保存持续授权。', { exact: true }).waitFor();
  assert.equal(
    (await api('/api/v1/account/capability-authorizations')).capabilities.find(
      (c) => c.id === 'files.read'
    ).mode,
    'allow'
  );
  await page.reload();
  await details.waitFor();
  await details.getByText('持续允许', { exact: true }).first().waitFor();
  await context.route('**/api/v1/account/capability-settings/mode', (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: 'UNAVAILABLE', message: 'isolated write transport failure' } }
    })
  );
  await chooseDetail('停用', 503);
  await details.getByText('保存失败或权限已变化，请刷新后核对。', { exact: true }).waitFor();
  assert.equal(
    (await api('/api/v1/account/capability-authorizations')).capabilities.find(
      (c) => c.id === 'files.read'
    ).mode,
    'allow'
  );
  await context.unroute('**/api/v1/account/capability-settings/mode');
  await chooseDetail('停用');
  await details.getByText('已关闭。', { exact: true }).waitFor();
  await chooseDetail('未设置');
  await details.getByText('已设为未设置。', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'detail-desktop.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'hidden' });
  report.checks.push(
    'capability details save through the same authority, survive reload, show failed writes and recover'
  );
  await area.getByRole('textbox', { name: '搜索系统能力' }).fill('files.read');
  const shell = page.locator('.app-authorizations-page');
  assert.equal(await shell.getByRole('heading', { level: 1 }).count(), 1);
  await shell.getByRole('tab', { name: '等待我决定', exact: true }).focus();
  await page.keyboard.press('Enter');
  await shell.getByText('没有待审批事项', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('view'), 'waiting');
  await shell.getByRole('tab', { name: '谁可以做什么', exact: true }).click();
  assert.equal(await search.inputValue(), 'files.read');
  report.checks.push(
    'two authorization views share one heading; keyboard switches and keeps the capability filter'
  );
  await page.screenshot({ path: join(evidence, 'desktop.png'), animations: 'disabled' });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await mode.waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    const bounds = await mode.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
    const records = area.getByRole('combobox', { name: '授权记录范围', exact: true });
    await records.focus();
    await page.keyboard.press('Enter');
    await page
      .locator('.ant-select-dropdown:visible')
      .getByText('调用记录', { exact: true })
      .click();
    await area.getByText('暂无调用授权记录', { exact: true }).waitFor();
    await page.locator('.ant-select-dropdown:visible').waitFor({ state: 'hidden' });
    await records.focus();
    await page.keyboard.press('Enter');
    await page
      .locator('.ant-select-dropdown:visible')
      .getByText('全部能力', { exact: true })
      .click();
    await page.locator('.ant-select-dropdown:visible').waitFor({ state: 'hidden' });
    await page.screenshot({ path: join(evidence, `narrow-${width}.png`), animations: 'disabled' });
    await area.getByRole('button', { name: '查看查看文件信息详情', exact: true }).click();
    await detailMode.waitFor();
    await chooseDetail('持续允许');
    await details.getByText('已保存持续授权。', { exact: true }).waitFor();
    assert.equal(
      (await api('/api/v1/account/capability-authorizations')).capabilities.find(
        (c) => c.id === 'files.read'
      ).mode,
      'allow'
    );
    await chooseDetail('未设置');
    await details.getByText('已设为未设置。', { exact: true }).waitFor();
    const detailBounds = await detailMode.boundingBox();
    assert(detailBounds && detailBounds.x >= 0 && detailBounds.x + detailBounds.width <= width);
    await detailMode.focus();
    await page.screenshot({ path: join(evidence, `detail-${width}.png`), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await details.waitFor({ state: 'hidden' });
  }
  report.checks.push(
    'direct capability link, Escape close, 390px and 320px layouts, keyboard tabs'
  );
  await context.route('**/api/v1/account/capability-authorizations**', (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: 'UNAVAILABLE', message: 'isolated transport failure' } }
    })
  );
  await page.reload();
  await area.getByText('授权信息暂时无法读取，请重试。').waitFor({ timeout: 45000 });
  await context.unroute('**/api/v1/account/capability-authorizations**');
  await area.getByRole('button', { name: '重试', exact: true }).click();
  await area.getByRole('combobox', { name: '执行主体', exact: true }).waitFor();
  await area.getByRole('textbox', { name: '搜索系统能力' }).fill('files.read');
  await mode.waitFor();
  report.checks.push('failed catalog read remains an error and retry recovers real data');
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  console.error(report.error);
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  process.send?.({ root, report });
  host?.app.server.closeAllConnections();
  await host?.close();
}
