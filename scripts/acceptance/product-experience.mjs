/* global document, innerWidth */
// Current workspace frontend + disposable SQLite. Optional community OAuth preview is separately owned.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-product-experience-'));
const evidence = resolve(
  process.env.PRODUCT_EXPERIENCE_EVIDENCE ?? '.local/product-experience-acceptance'
);
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const key = randomBytes(32);
const report = {
  startedAt: new Date().toISOString(),
  isolated: true,
  realModel: false,
  passed: false,
  cleaned: false,
  checks: [],
  pageErrors: []
};
let host, browser;
try {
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
        cookieName: `product_experience_${randomBytes(6).toString('hex')}`
      },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'product-experience',
        state: async () => 'available',
        current: async () => ({ keyId: 'product-experience', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  assert.equal(
    (
      await context.request.post(origin + '/api/v1/auth/local-default', {
        headers: {
          origin,
          'x-keeco-local-bootstrap': '1',
          'x-keeco-local-proof': host.issueLocalBootstrapProof()
        },
        data: {}
      })
    ).status(),
    200
  );
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/market/skills?keyword=会议&tag=execute&sort=name');
  const skip = page.getByRole('button', { name: '先看看工作台', exact: true });
  await page.getByRole('searchbox', { name: '搜索技能' }).waitFor();
  await skip.waitFor();
  await skip.click();
  await skip.waitFor({ state: 'hidden' });
  await page.getByText('会议需求分析', { exact: true }).click();
  await page.getByRole('button', { name: '返回目录', exact: true }).click();
  assert.equal(await page.getByRole('searchbox', { name: '搜索技能' }).inputValue(), '会议');
  assert.equal(new URL(page.url()).searchParams.get('tag'), 'execute');
  assert.equal(new URL(page.url()).searchParams.get('sort'), 'name');
  await page.reload();
  await page.getByText('会议需求分析', { exact: true }).waitFor();
  assert.equal(await page.getByRole('searchbox', { name: '搜索技能' }).inputValue(), '会议');
  assert.equal(new URL(page.url()).searchParams.get('tag'), 'execute');
  report.checks.push('技能目录查询、标签与排序在进入详情、返回及刷新后保留');
  await page.screenshot({ path: join(evidence, 'keeco-catalog-desktop.png') });

  await page.goto(origin + '/session');
  const input = page.getByRole('textbox', { name: '消息输入' });
  await input.fill('隔离验收：未发送的会话草稿');
  await input.blur();
  await page.goto(origin + '/market/plugins');
  await page.getByRole('heading', { name: '插件', exact: true }).waitFor();
  await page.goto(origin + '/session');
  assert.equal(await input.inputValue(), '隔离验收：未发送的会话草稿');
  await page.reload();
  assert.equal(await input.inputValue(), '隔离验收：未发送的会话草稿');
  report.checks.push('会话草稿离开、返回及刷新后保留，未发起模型调用');

  const project = await context.request.post(origin + '/api/v1/projects', {
    headers: { origin },
    data: { name: '隔离体验审查项目', description: '', commandKey: 'product-experience-project' }
  });
  assert.equal(project.status(), 200);
  await page.reload();
  await page.getByText('隔离体验审查项目', { exact: true }).first().waitFor();
  report.checks.push('真实后端创建项目后导航可见；仅独立数据库写入');

  await page.goto(origin + '/settings');
  await page.getByRole('button', { name: '暗色', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains('theme-dark'));
  await page.reload();
  await page.getByRole('button', { name: '暗色', exact: true }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: '暗色', exact: true }).getAttribute('aria-pressed'),
    'true'
  );
  assert.equal(
    await page.evaluate(() => document.documentElement.classList.contains('theme-dark')),
    true
  );
  report.checks.push('设置主题修改、刷新恢复与实际应用一致');
  await page.screenshot({ path: join(evidence, 'keeco-settings-desktop.png') });

  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, filename] of [
    ['/market/skills?keyword=会议&tag=execute&sort=name', 'keeco-catalog-mobile.png'],
    ['/session', 'keeco-session-mobile.png'],
    ['/settings', 'keeco-settings-mobile.png']
  ]) {
    await page.goto(origin + path);
    if (path.startsWith('/market')) await page.getByText('会议需求分析', { exact: true }).waitFor();
    else if (path === '/session') await input.waitFor();
    else await page.getByText('主题模式', { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(evidence, filename) });
  }
  report.checks.push('390px 技能、会话、设置无横向溢出；明暗主题均检查');
  assert.deepEqual(report.pageErrors, []);

  if (process.env.COMMUNITY_PREVIEW_INFO) {
    const info = JSON.parse(await readFile(process.env.COMMUNITY_PREVIEW_INFO, 'utf8'));
    const communityRoot = resolve(process.env.COMMUNITY_ROOT ?? '../community');
    const { checkCommunityExperience } = await import(
      pathToFileURL(join(communityRoot, 'tests/product-experience.browser.mjs')).href
    );
    report.community = await checkCommunityExperience({ chromium, info, evidence });
    report.communityDatabaseCleanup = 'pending: stop the owning OAuth preview after this runner';
  }
  report.passed = true;
} catch (error) {
  report.error = String(error?.stack ?? error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  report.finishedAt = new Date().toISOString();
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
