/* global document */
// Isolated personal-local host. Does not touch the daily database.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-office-templates-')));
const evidence = resolve(process.argv[2] || '.local/office-templates-browser');
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  pageErrors: [],
  checks: []
};
let host;
let browser;
let page;
try {
  const staticRoot = resolve('dist/client');
  await access(join(staticRoot, 'index.html'));
  await mkdir(evidence, { recursive: true });
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { host: '127.0.0.1', port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `office_templates_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    }),
    {
      staticRoot,
      admissionRuns: true,
      hostKey: {
        id: 'office-templates-browser',
        state: async () => 'available',
        current: async () => ({ keyId: 'office-templates-browser', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // Never follow a development frontend redirect into another host during acceptance.
  await context.route(/^https?:/, (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
  );
  const bootstrap = await context.request.post(`${origin}/api/v1/auth/local-host`, {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(bootstrap.status(), 200);
  page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.setDefaultTimeout(40_000);
  await page.goto(`${origin}/market/templates`, { waitUntil: 'domcontentloaded' });
  const row = page.getByRole('link', { name: '查看商务汇报 PPT' });
  await row.waitFor();
  await row.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: '商务汇报' }).waitFor();
  report.checks.push('keyboard opens the theme detail');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '使用模板' }).waitFor();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth + 1),
    true
  );
  report.checks.push('narrow detail does not overflow');
  const back = await page.getByRole('button', { name: '返回模板' }).boundingBox();
  const use = page.getByRole('button', { name: '使用模板' });
  const action = await use.boundingBox();
  assert.ok(
    back &&
      action &&
      Math.max(back.y, action.y) < Math.min(back.y + back.height, action.y + action.height)
  );
  await use.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '交给助手起草' }).click();
  const draft = page.getByRole('dialog', { name: '交给助手起草' });
  await draft.waitFor();
  await page.keyboard.press('Escape');
  await draft.waitFor({ state: 'hidden' });
  report.checks.push('assistant draft opens from the compact detail header');
  await page.setViewportSize({ width: 1440, height: 900 });
  const createResponse = page.waitForResponse(
    (response) => response.url().includes('/tools/create') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: '使用模板' }).click();
  await page.getByRole('menuitem', { name: '用此模板新建' }).click();
  const created = await createResponse;
  assert.equal(created.status(), 200);
  const createdBody = await created.json();
  const documentId = createdBody.documentId ?? createdBody.result?.documentId;
  assert.match(
    String(documentId),
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
  );
  report.documentId = documentId;
  report.checks.push('create from template returned a document');
  await page
    .getByText('正在打开…')
    .waitFor({ state: 'hidden' })
    .catch(() => {});
  const saveAs = page.getByRole('button', { name: '存为模板' });
  const more = page.getByRole('button', { name: '更多文件操作' });
  await saveAs.or(more).first().waitFor({ timeout: 20_000 });
  const welcome = page.locator('.ant-modal-wrap:visible');
  if (await welcome.count()) {
    await page.keyboard.press('Escape');
    await welcome
      .first()
      .waitFor({ state: 'hidden', timeout: 5000 })
      .catch(async () => {
        await page.locator('button.ant-modal-close:visible').click({ timeout: 5000 });
        await welcome.first().waitFor({ state: 'hidden' });
      });
  }
  if ((await saveAs.count()) === 0) await more.click();
  const dialog = page.getByRole('dialog', { name: '存为模板' });
  await saveAs.click();
  await dialog.getByRole('textbox', { name: '名称' }).fill('隔离验收稿');
  const saveResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/tools/savetemplate') && response.request().method() === 'POST'
  );
  await dialog.getByRole('button', { name: '保存' }).click();
  assert.equal((await saveResponse).status(), 200);
  report.checks.push('editor saved the document as a template');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/market/templates`, { waitUntil: 'domcontentloaded' });
  const savedRow = page.getByRole('link', { name: '查看隔离验收稿 PPT' });
  await savedRow.waitFor();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth + 1),
    true
  );
  report.checks.push('narrow list does not overflow');
  await savedRow.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: '隔离验收稿' }).waitFor();
  const purposeInputs = page.locator('.office-template-purpose input');
  const purposeCount = await purposeInputs.count();
  for (let index = 0; index < purposeCount; index += 1) {
    await purposeInputs.nth(index).fill(index === 0 ? '封面' : '正文');
  }
  const confirm = page.getByRole('button', { name: '确认用途' });
  await confirm.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('status').filter({ hasText: '已确认用途' }).waitFor();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth + 1),
    true
  );
  report.checks.push('keyboard confirmed purposes on a narrow screen');
  await page.setViewportSize({ width: 1440, height: 900 });
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  const pngPath = join(root, 'mark.png');
  const gifPath = join(root, 'mark.gif');
  await writeFile(pngPath, png);
  await writeFile(gifPath, Buffer.from('GIF89a'));
  await page.goto(`${origin}/market/templates`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '品牌' }).click();
  await page.getByRole('button', { name: '新建品牌' }).click();
  await page.getByRole('textbox', { name: '名称' }).fill('星河');
  await page.getByRole('textbox', { name: '强调色' }).fill('8C3A2F');
  await page.getByRole('textbox', { name: '字体' }).fill('Source Han Sans SC');
  const logoInput = page.locator('input[type="file"][accept*="png"]');
  await logoInput.setInputFiles(gifPath);
  await page.getByRole('status').filter({ hasText: '标志只接受 PNG 或 JPEG' }).waitFor();
  report.checks.push('brand logo rejects other images');
  await logoInput.setInputFiles(pngPath);
  const saveBrand = page.waitForResponse(
    (response) =>
      response.url().includes('/tools/savebrand') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: '保存' }).focus();
  await page.keyboard.press('Enter');
  assert.equal((await saveBrand).status(), 200);
  const savedBrand = page.getByRole('listitem').filter({ hasText: '星河' });
  await savedBrand.getByText('Source Han Sans SC').waitFor();
  await savedBrand.getByText('标志').waitFor();
  report.checks.push('keyboard saved a brand kit');
  const setDefault = page.waitForResponse(
    (response) =>
      response.url().includes('/tools/setdefaults') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: '设为默认' }).click();
  assert.equal((await setDefault).status(), 200);
  await page.getByRole('status').filter({ hasText: '当前默认' }).waitFor();
  report.checks.push('brand set as default');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth + 1),
    true
  );
  report.checks.push('narrow brand form does not overflow');
  await page.setViewportSize({ width: 1440, height: 900 });
  async function changeOfficeState(enable) {
    await page.goto(`${origin}/market/plugins?view=installed`, { waitUntil: 'domcontentloaded' });
    await page
      .getByRole('link')
      .filter({ hasText: '创建、检查和修改 Word、Excel 与 PowerPoint 文件。' })
      .click();
    await page.getByRole('button', { name: '管理', exact: true }).click();
    const toggle = page.getByRole('switch', { name: '启用插件' });
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-checked'), String(!enable));
    const changed = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith(enable ? '/enable' : '/disable')
    );
    await toggle.click();
    assert.equal((await changed).ok(), true);
    await page.getByRole('switch', { name: '启用插件', checked: enable }).waitFor();
  }
  await changeOfficeState(false);
  report.checks.push('office plugin disabled');
  await page.goto(`${origin}/market/templates`, { waitUntil: 'domcontentloaded' });
  await page.getByText('插件已停用或暂不可用').waitFor();
  report.checks.push('templates section hidden while disabled');
  await changeOfficeState(true);
  await page.goto(`${origin}/market/templates`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('link', { name: '查看商务汇报 PPT' }).waitFor();
  report.checks.push('templates return after re-enable');
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error);
  if (page) {
    report.pageUrl = page.url();
    report.pageText = (
      await page
        .locator('body')
        .innerText()
        .catch(() => '')
    ).slice(0, 2000);
    report.buttons = await page.locator('button').evaluateAll((nodes) =>
      nodes.slice(0, 40).map((node) => ({
        label: node.getAttribute('aria-label'),
        text: (node.textContent || '').trim().slice(0, 40),
        className: String(node.className).slice(0, 80)
      }))
    );
    await page
      .screenshot({ path: join(evidence, 'failure.png'), animations: 'disabled' })
      .catch(() => {});
  }
  throw error;
} finally {
  await browser?.close().catch(() => {});
  await host?.close().catch(() => {});
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
}
