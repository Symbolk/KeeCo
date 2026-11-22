/** Workspace frontend + isolated SQLite; no daily data or cloud resources. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-project-files-browser-'));
const evidence = resolve('.local/project-files-local-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const key = randomBytes(32);
const report = {
  isolated: true,
  checks: [],
  unavailableRequests: [],
  passed: false,
  cleaned: false
};
let host, browser, page;
const errors = [];
try {
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `project-files_${randomBytes(6).toString('hex')}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'project-files-browser',
        state: async () => 'available',
        current: async () => ({ keyId: 'project-files-browser', key }),
        historical: async () => null,
        close: async () => {}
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
  const { project } = await post('/api/v1/projects', {
    name: '灵玑',
    commandKey: 'highlight-browser-project'
  });
  let call = 0;
  const office = async (operation, input) => {
    const response = await context.request.post(
      `${origin}/api/self/v1/plugins/deployment%3Akeeco.office.office/tools/${operation}`,
      {
        headers: { origin, 'idempotency-key': `project-files-${++call}` },
        data: { input }
      }
    );
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  const doc = await office('create', { format: 'markdown', title: '项目需求' });
  const pinned = await office('transact', {
    documentId: doc.documentId,
    commands: [
      {
        type: 'patchSourceRange',
        startCharacter: 0,
        endCharacter: 1,
        expectedText: '\n',
        replacement: '# 固定版本内容\n'
      }
    ]
  });
  const { material } = await post(`/api/v1/projects/${project.id}/materials`, {
    documentId: doc.documentId,
    commandKey: 'reference-add'
  });
  assert.equal(material.pinnedVersion, pinned.version);
  await office('transact', {
    documentId: doc.documentId,
    commands: [
      {
        type: 'replaceSourceText',
        find: '固定版本内容',
        replacement: '最新未引用内容',
        expectedMatches: 1
      }
    ]
  });
  await post(`/api/v1/projects/${project.id}/files/write`, {
    path: 'README.md',
    content: '# 项目文件内容',
    expectedVersion: 0
  });
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('response', (response) => {
    if (response.status() >= 500)
      report.unavailableRequests.push({
        path: new URL(response.url()).pathname,
        status: response.status()
      });
  });
  page.on('console', (message) => {
    if (message.type() === 'error') console.error('browser:', message.text());
  });
  await page.goto(`${origin}/session?project=${project.id}&tab=materials`, {
    waitUntil: 'networkidle'
  });
  await page.getByRole('heading', { name: '文件', exact: true }).waitFor();
  assert.equal(await page.getByRole('tab', { name: '资料', exact: true }).count(), 0);
  assert.match(page.url(), /tab=files/);
  const tree = page.locator('.file-navigation-rail');
  await tree.getByText('README.md', { exact: true }).waitFor();
  await tree.getByText('项目参考', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'files.png'), fullPage: true });
  report.checks.push(
    'legacy materials URL opens unified Files; project navigation remains; files and labeled references share a tree'
  );
  await tree.getByText('项目需求.md', { exact: true }).dblclick();
  const preview = page.getByRole('region', { name: '项目参考固定版本' });
  await preview.getByText('# 固定版本内容', { exact: true }).waitFor();
  assert.equal(await preview.getByText('最新未引用内容', { exact: false }).count(), 0);
  await preview.getByText('固定 v2 · 已有新版本 · 只读', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'reference.png'), fullPage: true });
  report.checks.push('reference preview reads pinned v2 after source advances to v3');
  await tree.getByRole('button', { name: '快速打开文件（Ctrl / ⌘ P）' }).click();
  await page.getByRole('dialog').getByRole('combobox').fill('项目需求');
  await page.getByRole('option').getByText('项目参考 · 固定 v2').waitFor();
  await page.getByRole('dialog').getByRole('combobox').press('Enter');
  report.checks.push('unified quick open finds references by name with version labels');
  await tree.getByText('README.md', { exact: true }).dblclick();
  await page.getByRole('button', { name: '管理项目参考' }).click();
  await page.getByRole('button', { name: '移除引用', exact: true }).click();
  await page.getByText('仅移除本项目对文档的引用，原文档与历史版本保留。').waitFor();
  await page.getByRole('button', { name: '确认', exact: true }).click();
  await page.getByText('尚未添加项目参考', { exact: true }).waitFor();
  assert.equal(
    (await office('inspect', { documentId: doc.documentId, targetVersion: 2 })).version,
    2
  );
  const after = await (
    await context.request.get(`${origin}/api/v1/projects/${project.id}/files/entry?path=README.md`)
  ).json();
  assert.equal(after.text, '# 项目文件内容');
  report.checks.push(
    'removing reference preserves the source, its historical revision and project file'
  );
  await page.getByRole('button', { name: '引用文档', exact: true }).first().click();
  const picker = page.getByRole('dialog', { name: '添加项目参考' });
  await picker.getByRole('button', { name: /项目需求.md/ }).click();
  await page.getByText('markdown · 固定 v3 · 当前版本', { exact: true }).waitFor();
  report.checks.push('explicit re-add pins the current version');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(evidence, 'mobile.png'), fullPage: true });
  assert.deepEqual(errors, []);
  report.passed = true;
  await rm(join(evidence, 'failure.png'), { force: true });
  await rm(join(evidence, 'failure.txt'), { force: true });
} catch (error) {
  if (page) {
    await page.screenshot({ path: join(evidence, 'failure.png'), fullPage: true });
    await writeFile(
      join(evidence, 'failure.txt'),
      (await page.locator('body').innerText()) + '\n' + errors.join('\n')
    );
  }
  throw error;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report, null, 2));
