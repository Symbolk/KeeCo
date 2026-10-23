/** Bundled skill catalog and composer UI on an isolated personal-local host. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-coding-skills-ui-'));
const evidence = resolve('.local/coding-skills-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const report = { isolated: true, realModel: false, checks: [], passed: false, cleaned: false };
let host, browser;
try {
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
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
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'isolated_coding_skill_ui'
      },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'coding-skill-ui',
        state: async () => 'available',
        current: async () => ({ keyId: 'coding-skill-ui', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  const denied = await context.request.get(`${origin}/api/v1/skill`);
  assert.equal(denied.status(), 401);
  const login = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    headers: { origin, 'x-keeco-local-bootstrap': '1' },
    data: {}
  });
  assert.equal(login.status(), 200);
  const rows = host.runtime.composition.snapshot();
  assert.equal(rows.filter((row) => row.id === 'keeco-coding' && row.active).length, 1);
  assert.ok(!rows.some((row) => row.id === 'keeco-coding-skills'));
  const detail = await context.request.get(
    origin + '/api/v1/plugin-market/catalog/entry?sourceNamespace=bundled&packageKey=coding'
  );
  assert.equal(detail.status(), 200);
  const entry = await detail.json();
  assert.equal(entry.found, true);
  assert.equal(
    entry.documentationFiles.filter((file) => file.path.endsWith('/SKILL.md')).length,
    4
  );
  report.checks.push('one parent plugin owns and documents its four bundled skills');
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  report.pageErrors = errors;
  report.requestFailures = [];
  page.on('requestfailed', (request) =>
    report.requestFailures.push({ url: request.url(), error: request.failure()?.errorText })
  );
  await page.goto(`${origin}/skills`, { waitUntil: 'networkidle' });
  const welcome = page.getByRole('heading', { name: '欢迎使用 KeeCo', exact: true });
  if (await welcome.isVisible()) {
    await page.getByRole('button', { name: '先看看工作台', exact: true }).click();
    await welcome.waitFor({ state: 'hidden' });
  }
  for (const name of ['编程需求分析', '代码开发与验证', 'Git 版本管理', '代码审查'])
    await page.getByText(name, { exact: true }).waitFor();
  await page.screenshot({
    path: join(evidence, 'coding-skills-catalog.png'),
    animations: 'disabled'
  });
  await page.getByText('代码开发与验证', { exact: true }).click();
  await page.getByText(/编辑前读取对应文件/).waitFor();
  await page.screenshot({
    path: join(evidence, 'coding-skill-detail.png'),
    animations: 'disabled'
  });
  report.checks.push(
    'four shipped coding skills are visible in the shared catalog; detail reads the published instruction revision'
  );
  await page.getByRole('button', { name: '在会话中使用', exact: true }).click();
  await page
    .getByRole('region', { name: '消息输入区', exact: true })
    .getByText(/^\/?代码开发与验证$/)
    .waitFor();
  await page.screenshot({
    path: join(evidence, 'coding-skill-composer.png'),
    animations: 'disabled'
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page
    .getByRole('region', { name: '消息输入区', exact: true })
    .getByText(/^\/?代码开发与验证$/)
    .waitFor();
  report.checks.push(
    'the shared composer selects a published coding skill and restores the selection after reload'
  );
  assert.deepEqual(errors, []);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) {
    report.visibleText = (await page.locator('body').innerText()).slice(-6000);
    await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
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
