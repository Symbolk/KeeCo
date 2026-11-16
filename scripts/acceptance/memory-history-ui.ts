/** Isolated real owners and shared UI. No model call or daily-profile writes. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type APIResponse, type Browser, type Page } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';

const evidence = resolve('.local/memory-history-ui-final');
await mkdir(evidence, { recursive: true });
const directory = await mkdtemp(join(tmpdir(), 'keeco-memory-history-ui-'));
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  actualModelConversation: false,
  pageErrors: [] as string[],
  failure: null as string | null
};
let browser: Browser | undefined;
let page: Page | undefined;
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
try {
  const allocation = createServer();
  await new Promise<void>((done) => allocation.listen(0, '127.0.0.1', done));
  const port = (allocation.address() as { port: number }).port;
  await new Promise<void>((done) => allocation.close(() => done()));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      personal: { dataRoot: join(directory, 'data') },
      artifacts: { directory: join(directory, 'attachments') },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'isolated_memory_history_ui'
      },
      dev: { ui: { upstream: process.argv[2] ?? 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-memory-history',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-memory-history', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1904, height: 958 } });
  await context.addInitScript(() => {
    localStorage.setItem('tlaic.app.themePackageId', 'default');
    localStorage.setItem('tlaic.app.themeMode', 'light');
  });
  const bootstrap = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(bootstrap.status(), 200);
  const projectResponse = await context.request.post(origin + '/api/v1/projects', {
    headers: { origin },
    data: { name: '春季发布', commandKey: newEntityId() }
  });
  assert.equal(projectResponse.status(), 200);
  const project = (await projectResponse.json()).project as { id: string };
  const secondProject = await context.request.post(origin + '/api/v1/projects', {
    headers: { origin },
    data: { name: '产品体验走查', commandKey: newEntityId() }
  });
  assert.equal(secondProject.status(), 200);
  const scopes = await context.request.get(origin + '/api/v1/memory/scopes');
  assert.equal(scopes.status(), 200);
  const scope = ((await scopes.json()) as { scopes: { kind: string; id: string }[] }).scopes.find(
    (item) => item.kind === 'personal'
  );
  assert.ok(scope);
  const texts = [
    '第一版：会议纪要保留原始转写。',
    '第二版：授权范围必须可核对，失败后保留上下文。',
    '第三版：记忆和决策只在对应会话事件中出现。'
  ];
  page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  const reads: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/memory/document/history'))
      reads.push(request.url());
  });
  await page.goto(origin + '/market/plugins', { waitUntil: 'domcontentloaded' });
  const skip = page.getByRole('button', { name: '先看看工作台', exact: true });
  const memoryEntry = page.getByRole('link', { name: /LinKeeMem/ });
  await memoryEntry.or(skip).first().waitFor();
  if (await skip.isVisible()) await skip.click();
  assert.equal(await memoryEntry.getAttribute('href'), '/memory/personal');
  await memoryEntry.focus();
  await page.keyboard.press('Enter');
  await page.waitForURL('**/memory/personal');
  const personalCard = page.getByRole('link', { name: '个人记忆', exact: true });
  await personalCard.waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: join(evidence, 'catalog-desktop.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(evidence, 'catalog-narrow.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '项目', exact: true }).click();
  await page.waitForURL('**/memory/personal?section=project');
  await personalCard.waitFor({ state: 'hidden' });
  await page.getByRole('link', { name: '产品体验走查', exact: true }).waitFor();
  const projectCard = page.getByRole('link', { name: '春季发布', exact: true });
  await projectCard.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: '春季发布', exact: true }).waitFor();
  await page.getByRole('button', { name: '返回列表' }).click();
  assert.ok(await projectCard.evaluate((node) => node === document.activeElement));
  await page.getByRole('button', { name: '全部', exact: true }).click();
  await personalCard.focus();
  await page.keyboard.press('Enter');
  const add = page.getByRole('button', { name: '添加记忆', exact: true });
  await add.waitFor();
  const addBounds = await add.boundingBox();
  assert.ok(addBounds && addBounds.x >= 0 && addBounds.x + addBounds.width <= 390);
  await page.screenshot({ path: join(evidence, 'first-write-narrow.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({
    path: join(evidence, 'first-write-desktop.png'),
    animations: 'disabled'
  });
  await add.click();
  await page.getByRole('textbox', { name: '记忆正文' }).fill(texts[0]!);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /保\s*存/ })
    .click();
  await page.getByText(texts[0]!, { exact: true }).waitFor();
  for (const text of texts.slice(1)) {
    const saved: APIResponse = await context.request.post(origin + '/api/v1/memory/document', {
      headers: { origin },
      data: {
        scope: { kind: scope.kind, id: scope.id },
        commandId: newEntityId(),
        memory: { text },
        enabled: true,
        private: true
      }
    });
    assert.equal(saved.status(), 200);
  }
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText(texts[2]!, { exact: true }).waitFor();
  await page.getByRole('searchbox', { name: '搜索记忆' }).fill('不在正文中的词');
  await page.getByText('没有匹配的记忆').waitFor();
  await page.getByRole('button', { name: '清除搜索', exact: true }).click();
  await page.getByText(texts[2]!, { exact: true }).waitFor();
  await page.getByRole('button', { name: '使用预览' }).click();
  const preview = page.getByRole('dialog', { name: '记忆使用预览' });
  await preview.getByRole('textbox', { name: '预览问题' }).fill('记忆和决策');
  await preview.getByRole('button', { name: /^预\s*览$/ }).click();
  await preview.getByText(/^会使用/).waitFor();
  await page.keyboard.press('Escape');
  await preview.waitFor({ state: 'hidden' });
  await page.screenshot({ path: join(evidence, 'document-desktop.png') });
  const openHistory = async () => {
    const history = page!.getByRole('button', { name: '版本历史', exact: true });
    await history.click();
  };
  await openHistory();
  const dialog = page.getByRole('dialog', { name: '版本历史' });
  await dialog.getByText(texts[2]!, { exact: true }).waitFor();
  assert.ok(reads.some((url) => new URL(url).pathname.endsWith('/history/index')));
  assert.equal(
    reads.some((url) => new URL(url).pathname.endsWith('/document/history')),
    false
  );
  await dialog.getByRole('combobox', { name: '版本' }).click();
  await page
    .locator('.ant-select-item-option')
    .filter({ hasText: /版本 2/ })
    .click();
  await dialog.getByText(texts[1]!, { exact: true }).waitFor();
  await page.locator('.ant-select-dropdown:visible').waitFor({ state: 'hidden' });
  assert.equal(await dialog.getByText(texts[2]!, { exact: true }).count(), 0);
  await page.screenshot({ path: join(evidence, 'history-desktop.png'), fullPage: true });
  await dialog.getByRole('button', { name: '恢复到编辑器', exact: true }).click();
  const editor = page.getByRole('textbox', { name: '记忆正文' });
  await editor.waitFor();
  assert.equal(await editor.inputValue(), texts[1]);
  const stored = await context.request.get(
    origin + `/api/v1/memory/document?kind=personal&id=${scope.id}`
  );
  assert.equal((await stored.json()).memory.text, texts[2]);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /取\s*消/ })
    .click();
  await editor.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileEdit = page.getByRole('button', { name: '编辑记忆' });
  await mobileEdit.waitFor();
  const toolbar = await mobileEdit.boundingBox();
  assert.ok(toolbar && toolbar.x >= 0 && toolbar.x + toolbar.width <= 390);
  await page.screenshot({ path: join(evidence, 'document-narrow.png'), animations: 'disabled' });
  await openHistory();
  await dialog.getByText(texts[2]!, { exact: true }).waitFor();
  await dialog.getByRole('combobox', { name: '版本' }).click();
  await page
    .locator('.ant-select-item-option')
    .filter({ hasText: /版本 1/ })
    .click();
  await dialog.getByText(texts[0]!, { exact: true }).waitFor();
  await page.locator('.ant-select-dropdown:visible').waitFor({ state: 'hidden' });
  const bounds = await dialog.boundingBox();
  assert.ok(bounds && bounds.x >= -1 && bounds.x + bounds.width <= 391);
  await page.screenshot({ path: join(evidence, 'history-narrow.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await page.goto(origin + '/memory/personal?section=project&scope=' + project.id);
  await page.getByRole('heading', { name: '春季发布' }).waitFor();
  await add.waitFor();
  assert.equal(await page.getByText(texts[2]!, { exact: true }).count(), 0);
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    storageState: await context.storageState()
  });
  try {
    const reader = await phone.newPage();
    reader.on('pageerror', (error) => report.pageErrors.push(error.message));
    await reader.goto(origin + '/memory/personal');
    await reader.getByRole('link', { name: '个人记忆', exact: true }).click();
    await reader.getByText(texts[2]!, { exact: true }).waitFor();
    assert.equal(await reader.getByRole('button', { name: '编辑记忆' }).count(), 0);
    await reader.screenshot({
      path: join(evidence, 'phone-read-only.png'),
      animations: 'disabled'
    });
    await reader.getByRole('button', { name: '版本历史' }).click();
    const history = reader.getByRole('dialog', { name: '版本历史' });
    await history.getByText(texts[2]!, { exact: true }).waitFor();
    assert.equal(await history.getByRole('button', { name: '恢复到编辑器' }).count(), 0);
  } finally {
    await phone.close();
  }
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  await page?.screenshot({ path: join(evidence, 'failure.png'), fullPage: true }).catch(() => {});
} finally {
  const closed = await Promise.allSettled([browser?.close(), host?.close()]);
  await rm(directory, { recursive: true, force: true });
  report.cleaned = closed.every((result) => result.status === 'fulfilled');
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify(report));
if (!report.passed || !report.cleaned) process.exitCode = 1;
