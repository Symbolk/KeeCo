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
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const bootstrap = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(bootstrap.status(), 200);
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
  for (const text of texts) {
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
  page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  const reads: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/memory/document/history'))
      reads.push(request.url());
  });
  await page.goto(origin + '/memory/personal?section=personal', { waitUntil: 'domcontentloaded' });
  const skip = page.getByRole('button', { name: '先看看工作台', exact: true });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  await page.getByText(texts[2]!, { exact: true }).waitFor();
  await page.getByRole('button', { name: '版本历史', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '版本历史' });
  await dialog.getByText(texts[2]!, { exact: true }).waitFor();
  assert.ok(reads.some((url) => new URL(url).pathname.endsWith('/history/index')));
  assert.equal(
    reads.some((url) => new URL(url).pathname.endsWith('/document/history')),
    false
  );
  await dialog.getByRole('combobox', { name: '版本' }).click();
  await page.locator('.ant-select-item-option').filter({ hasText: /^#2 ·/ }).click();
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
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '版本历史', exact: true }).click();
  await dialog.getByText(texts[2]!, { exact: true }).waitFor();
  await dialog.getByRole('combobox', { name: '版本' }).click();
  await page.locator('.ant-select-item-option').filter({ hasText: /^#1 ·/ }).click();
  await dialog.getByText(texts[0]!, { exact: true }).waitFor();
  await page.locator('.ant-select-dropdown:visible').waitFor({ state: 'hidden' });
  const bounds = await dialog.boundingBox();
  assert.ok(bounds && bounds.x >= -1 && bounds.x + bounds.width <= 391);
  await page.screenshot({ path: join(evidence, 'history-narrow.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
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
