/** Isolated account, encrypted store and browser; provider protocol responses are explicit fixtures. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-repository-browser-'));
const evidence = resolve('.local/repository-connections-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`,
  key = randomBytes(32);
const report = {
  isolated: true,
  upstream: 'deterministic provider protocol fixtures',
  realRemoteAccount: false,
  checks: [],
  passed: false,
  cleaned: false
};
let host, browser, page;
const seen = [];
let rejected = false;
let reviewHead = 'a'.repeat(40),
  changeDuringFiles = false;
const reviewBase = 'b'.repeat(40);
const reviewPatch = '@@ -1 +1 @@\n-export const value = 1;\n+export const value = 2;\n';
let createdPull = null;
const writes = [];
const transport = {
  async post({ url, body }) {
    writes.push({ url, body });
    createdPull = {
      number: 13,
      title: body.title,
      body: body.body,
      draft: body.draft,
      state: 'open',
      user: { login: 'fixture-owner' },
      head: { ref: body.head, sha: reviewHead },
      base: { ref: body.base, sha: reviewBase }
    };
    return { status: 201, json: createdPull };
  },
  async get({ url, token }) {
    const target = new URL(url);
    const path = target.pathname.replace('/api/v5', '');
    seen.push({ path, provider: target.hostname, token });
    if (path === '/user')
      return {
        status: 200,
        json: { id: token === 'another-account-token' ? 2 : 1, login: 'fixture-owner' }
      };
    if (rejected) return { status: 403, json: { message: token } };
    const pull = {
      number: 12,
      title: '核对文件同步变更',
      body: '修复文件保存后的刷新行为。',
      state: 'open',
      user: { login: 'fixture-owner' },
      head: { ref: 'feature/editor', sha: reviewHead },
      base: { ref: 'main', sha: reviewBase }
    };
    if (path.endsWith('/pulls'))
      return { status: 200, json: createdPull ? [createdPull, pull] : [pull] };
    if (path.includes('/branches/'))
      return {
        status: 200,
        json: { commit: { sha: path.endsWith('/main') ? reviewBase : reviewHead } }
      };
    if (path.endsWith('/pulls/12')) return { status: 200, json: pull };
    if (path.endsWith('/pulls/12/files')) {
      if (changeDuringFiles) {
        reviewHead = 'c'.repeat(40);
        changeDuringFiles = false;
      }
      return {
        status: 200,
        json: [
          {
            filename: 'src/sync.ts',
            status: 'modified',
            additions: 1,
            deletions: 1,
            patch: reviewPatch
          },
          { filename: 'assets/preview.png', status: 'added', additions: 0, deletions: 0 }
        ]
      };
    }
    const repository = {
      id: 120,
      owner: { login: 'fixture-owner' },
      name: 'desktop-app',
      path: 'desktop-app',
      private: true,
      description: '用于验证仓库、分支和连接状态的隔离项目',
      default_branch: 'main',
      archived: false
    };
    if (path === '/user/repos') return { status: 200, json: [repository] };
    if (path.endsWith('/branches'))
      return {
        status: 200,
        json: [
          { name: 'main', protected: true, commit: { sha: reviewBase } },
          { name: 'feature/editor', protected: false, commit: { sha: reviewHead } }
        ]
      };
    return { status: 200, json: repository };
  }
};
try {
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'isolated_repository_browser'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'silent' }
    }),
    {
      repositoryHosting: { github: { transport }, gitee: { transport } },
      hostKey: {
        id: 'repository-fixture-key',
        state: async () => 'available',
        current: async () => ({ keyId: 'repository-fixture-key', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    extraHTTPHeaders: { origin }
  });
  const boot = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    data: {},
    headers: {
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    }
  });
  assert.equal(boot.status(), 200);
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/profile/connections`);
  await page.getByRole('button', { name: '代码仓库', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '代码仓库', exact: true });
  await dialog.getByRole('button', { name: '连接账号', exact: true }).click();
  await dialog.getByLabel('访问令牌', { exact: true }).fill('first-fixture-token');
  await dialog.getByRole('button', { name: '验证并连接', exact: true }).click();
  await dialog.getByText('fixture-owner/desktop-app', { exact: true }).waitFor();
  const connections = (await (await context.request.get(`${origin}/api/v1/connections`)).json())
    .connections;
  const connection = connections.find((item) => item.connectorId === 'github');
  assert.ok(connection);
  assert.match(connection.accountLabel, /fixture-owner/);
  assert.equal(JSON.stringify(connections).includes('first-fixture-token'), false);
  const stored = await host.runtime.context.sqliteDatabase.query(
    "SELECT sealed_payload FROM credential_records WHERE scope='connection'"
  );
  assert.equal(stored.rows.length, 1);
  assert.equal(String(stored.rows[0].sealed_payload).includes('first-fixture-token'), false);
  report.checks.push(
    'verified account is stored in the isolated encrypted credential owner, and public connection responses omit the token'
  );
  await page.screenshot({ path: join(evidence, 'repository-list.png') });
  await dialog.getByText('fixture-owner/desktop-app', { exact: true }).click();
  await dialog.getByText('feature/editor', { exact: true }).waitFor();
  assert.equal(
    await dialog
      .getByRole('link', { name: '在 GitHub 打开仓库', exact: true })
      .getAttribute('href'),
    'https://github.com/fixture-owner/desktop-app'
  );
  await page.screenshot({ path: join(evidence, 'repository-branches.png') });
  report.checks.push(
    'browser reads repository privacy, default branch and actual branch protocol results from the selected connection'
  );
  await dialog.getByRole('button', { name: '返回仓库', exact: true }).click();
  await dialog.getByRole('button', { name: '更新令牌', exact: true }).click();
  await dialog.getByLabel('访问令牌', { exact: true }).fill('another-account-token');
  await dialog.getByRole('button', { name: '验证并更新令牌', exact: true }).click();
  await dialog.getByRole('alert').filter({ hasText: '另一个账号' }).waitFor();
  await dialog.getByLabel('访问令牌', { exact: true }).fill('rotated-fixture-token');
  await dialog.getByRole('button', { name: '验证并更新令牌', exact: true }).click();
  await dialog.getByText('fixture-owner/desktop-app', { exact: true }).waitFor();
  // Device registration runs independently; rotation must preserve exactly one service connection.
  const after = (
    await (await context.request.get(`${origin}/api/v1/connections`)).json()
  ).connections.filter((item) => item.kind === 'service');
  assert.equal(
    after.length,
    1,
    JSON.stringify(
      after.map(({ connectionId, connectorId, kind, accountLabel, status }) => ({
        connectionId,
        connectorId,
        kind,
        accountLabel,
        status
      }))
    )
  );
  assert.equal(after[0].connectionId, connection.connectionId);
  assert.deepEqual(after[0].grantedOperations, connection.grantedOperations);
  assert.equal(seen.at(-1).token, 'rotated-fixture-token');
  report.checks.push(
    'token update rejects an external account swap and preserves the connection ID and original operation grants'
  );
  rejected = true;
  await dialog.getByRole('button', { name: '刷新仓库', exact: true }).click();
  await dialog.getByRole('alert').filter({ hasText: '没有此操作的权限' }).waitFor();
  assert.equal(await dialog.getByText('此账号当前没有可读取的仓库。', { exact: true }).count(), 0);
  assert.equal((await dialog.innerText()).includes('rotated-fixture-token'), false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(evidence, 'repository-mobile-error.png') });
  assert.equal(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1
    ),
    false
  );
  report.checks.push(
    'provider denial remains an explicit scoped error without token echo or a fabricated empty list; shared dialog fits mobile'
  );
  rejected = false;
  const gitee = await context.request.post(`${origin}/api/v1/connections`, {
    data: {
      connectorId: 'gitee',
      visibility: 'personal',
      account: {
        accessToken: 'gitee-fixture-token',
        operations: ['repositories', 'repository', 'branches']
      }
    }
  });
  assert.equal(gitee.status(), 201);
  const giteeId = (await gitee.json()).connection.connectionId;
  const giteeRepos = await context.request.get(
    `${origin}/api/v1/repositories?provider=gitee&connectionId=${giteeId}`
  );
  assert.equal(giteeRepos.status(), 200);
  assert.equal((await giteeRepos.json()).repositories[0].provider, 'gitee');
  assert.equal(seen.at(-1).provider, 'gitee.com');
  await context.request.post(`${origin}/api/v1/connections/${giteeId}/disconnect`, { data: {} });
  const revoked = await context.request.get(
    `${origin}/api/v1/repositories?provider=gitee&connectionId=${giteeId}`
  );
  assert.equal(revoked.status(), 409);
  report.checks.push(
    'Gitee uses its own provider endpoint and revoked connections cannot read repositories'
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await dialog.getByRole('button', { name: '刷新仓库', exact: true }).click();
  await dialog.getByText('fixture-owner/desktop-app', { exact: true }).click();
  await dialog.getByRole('tab', { name: '合并请求', exact: true }).click();
  const readsBeforeConsent = seen.filter((item) => item.path.includes('/pulls')).length;
  await dialog.getByRole('button', { name: '允许读取合并请求', exact: true }).waitFor();
  assert.equal(readsBeforeConsent, 0);
  await dialog.getByRole('button', { name: '允许读取合并请求', exact: true }).click();
  await dialog.getByText('核对文件同步变更', { exact: true }).waitFor();
  await page.screenshot({
    path: join(evidence, 'repository-pull-list.png'),
    animations: 'disabled'
  });
  await dialog.getByRole('button', { name: '创建合并请求', exact: true }).click();
  await dialog.getByRole('button', { name: '允许创建合并请求', exact: true }).click();
  await dialog.getByRole('combobox', { name: '来源分支', exact: true }).click();
  await page.getByTitle('feature/editor', { exact: true }).click();
  await dialog.getByRole('textbox', { name: '合并请求标题', exact: true }).fill('完善文件保存回归');
  await dialog
    .getByRole('textbox', { name: '合并请求说明', exact: true })
    .fill('修复保存后的刷新。已验证文件读写和差异显示。');
  await page
    .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
    .waitFor({ state: 'hidden' });
  await page.screenshot({
    path: join(evidence, 'repository-create-pull.png'),
    animations: 'disabled'
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(
    () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1
  );
  assert.equal(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1
    ),
    false
  );
  await page.screenshot({
    path: join(evidence, 'repository-create-pull-mobile.png'),
    animations: 'disabled'
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await dialog.getByRole('button', { name: '创建草稿合并请求', exact: true }).click();
  await dialog.getByRole('button', { name: '打开合并请求 #13', exact: true }).waitFor();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].body.draft, true);
  await dialog.getByRole('button', { name: '刷新提交记录', exact: true }).click();
  await dialog.getByRole('button', { name: '打开 #13', exact: true }).waitFor();
  assert.equal(writes.length, 1);
  await dialog.getByRole('button', { name: '收起创建表单', exact: true }).click();
  report.checks.push(
    'explicit write consent, source/base selection, draft creation, durable submission lookup and narrow-screen form; exactly one provider write'
  );
  await dialog.getByText('核对文件同步变更', { exact: true }).click();
  await page.getByRole('tab', { name: 'desktop-app #12', exact: true }).waitFor();
  await dialog.waitFor({ state: 'hidden' });
  // This isolated account has no model. Reading repository files needs no model setup.
  const welcome = page.getByRole('heading', { name: '欢迎使用 KeeCo', exact: true });
  await welcome.waitFor();
  await page.keyboard.press('Escape');
  await welcome.waitFor({ state: 'hidden' });
  const review = page.getByRole('region', { name: '合并请求审阅', exact: true });
  await review.locator('.project-diff-renderer').waitFor();
  const history = page.getByRole('navigation', { name: '会话历史' });
  assert.ok(await history.isVisible());
  assert.equal(await history.getByRole('tree').count(), 0);
  await review.getByRole('button', { name: '并排查看', exact: true }).click();
  assert.equal(
    await review.getByRole('region', { name: 'Git 差异' }).getAttribute('data-layout'),
    'split'
  );
  await page.screenshot({
    path: join(evidence, 'repository-review-split.png'),
    animations: 'disabled'
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '恢复工作区', exact: true }).click();
  await page.getByRole('tab', { name: 'desktop-app #12', exact: true }).waitFor();
  await review.locator('.project-diff-renderer').waitFor();
  report.checks.push(
    'explicit review read consent opens a shared workspace tab with directory tree and rendered split diff; global session navigation and refresh restoration remain intact'
  );
  changeDuringFiles = true;
  await review.getByRole('button', { name: '刷新审阅', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: '提交已变化' }).waitFor();
  assert.equal(await page.locator('.repository-review .project-diff-renderer').count(), 0);
  await page.getByRole('button', { name: '重新读取详情和差异', exact: true }).click();
  await review.locator('.project-diff-renderer').waitFor();
  await review.getByText('cccccccc', { exact: true }).waitFor();
  report.checks.push(
    'a commit change during file retrieval rejects the stale diff; explicit reload reads the new revision'
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await review.getByRole('button', { name: '浏览文件', exact: true }).click();
  const files = page.getByRole('dialog', { name: '文件', exact: true });
  await files.getByText('assets', { exact: true }).click();
  await files.getByText('preview.png', { exact: true }).click();
  await review.getByText(/提供方未返回可显示的文本差异/).waitFor();
  assert.equal(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1
    ),
    false
  );
  await page.screenshot({
    path: join(evidence, 'repository-review-mobile.png'),
    animations: 'disabled'
  });
  report.checks.push(
    'mobile review reuses the file navigation drawer and missing binary patches are not presented as empty complete diffs'
  );
  assert.deepEqual(errors, []);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
