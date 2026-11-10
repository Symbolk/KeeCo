/** Shared history UI against isolated SQLite. Receipts are explicit read-only fixtures, not executed commands. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-history-ui-')));
const evidence = resolve('.local/project-execution-history-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const report = {
  isolated: true,
  realModel: false,
  commandExecution: 'synthetic history fixtures only',
  checks: [],
  uiErrors: [],
  passed: false,
  cleaned: false
};
let host, browser;
try {
  const directory = join(root, '历史验收项目');
  await mkdir(directory);
  await writeFile(join(directory, 'README.md'), '# 历史验收\n');
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'isolated_execution_history'
      },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'history-ui',
        state: async () => 'available',
        current: async () => ({ keyId: 'history-ui', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => directory
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  const login = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(login.status(), 200);
  const post = async (path, data) => {
    const response = await context.request.post(`${origin}${path}`, { data, headers: { origin } });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  const { selection } = await post('/api/v1/projects/local-folder/choose', {});
  const { project } = await post('/api/v1/projects/local-folder/create', {
    name: '历史验收项目',
    selectionToken: selection.token,
    commandKey: 'history-ui-project'
  });
  const me = await (await context.request.get(`${origin}/api/v1/me`)).json();
  const files = host.runtime.context.localCoding.files;
  const snapshot = await files.snapshot({ tenantId: me.tenantId, userId: me.id }, project.id);
  const sessionId = newEntityId();
  const ids = [];
  for (let index = 0; index < 45; index++) {
    const record = {
      id: newEntityId(),
      projectId: project.id,
      sessionId,
      command: ['node', '--test', `case-${index}.test.js`],
      cwd: '',
      sourceDigest: snapshot.digest,
      sourceSnapshotVersion: snapshot.version,
      excluded: [],
      status: 'interrupted',
      startedAt: new Date().toISOString(),
      completedAt: null,
      result: null,
      error: '界面验收历史记录，未执行命令。'
    };
    ids.push(record.id);
    await files.db.query('INSERT INTO local_code_executions VALUES(?,?,?,?,?,?,?)', [
      record.id,
      project.id,
      sessionId,
      newEntityId(),
      'history-ui',
      'fixture',
      JSON.stringify(record)
    ]);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.uiErrors.push(error.message));
  await page.goto(`${origin}/session?project=${project.id}`, { waitUntil: 'networkidle' });
  const welcome = page.getByRole('heading', { name: '欢迎使用 KeeCo', exact: true });
  if (await welcome.isVisible()) {
    await page.keyboard.press('Escape');
    await welcome.waitFor({ state: 'hidden' });
  }
  await page.getByRole('tab', { name: '文件', exact: true }).click();
  await page
    .getByRole('tree', { name: '项目文件' })
    .getByText('README.md', { exact: true })
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: '源代码管理', exact: true }).click();
  await page.getByRole('button', { name: '执行记录', exact: true }).click();
  const history = page.getByRole('region', { name: '项目执行记录' });
  await history.getByText(/case-44\.test\.js/).waitFor();
  assert.equal(await history.locator('article').count(), 20);
  assert.ok(await page.getByRole('navigation', { name: '会话历史' }).isVisible());
  await page.screenshot({ path: join(evidence, 'execution-history.png'), animations: 'disabled' });
  await history.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  const panelBounds = await history.boundingBox();
  const pagingBounds = await history
    .getByRole('navigation', { name: '执行记录分页' })
    .boundingBox();
  assert.ok(pagingBounds && panelBounds && Math.abs(pagingBounds.y - panelBounds.y) <= 20);
  await writeFile(join(directory, 'README.md'), '# 当前源码已经变化\n');
  await history.getByRole('button', { name: '更早记录' }).click();
  await history.getByText(/case-24\.test\.js/).waitFor();
  assert.equal(await history.locator('article').count(), 20);
  assert.equal(await history.getByText(/源码已变化，需要重新验证/).count(), 20);
  await history.getByRole('button', { name: '更早记录' }).click();
  await history.getByText(/case-4\.test\.js/).waitFor();
  assert.equal(await history.locator('article').count(), 5);
  assert.ok(await history.getByRole('button', { name: '更早记录' }).isDisabled());
  await history.getByRole('button', { name: '较新记录' }).click();
  await history.getByText(/case-24\.test\.js/).waitFor();
  report.checks.push(
    'no-Git project exposes history in the workspace tab with global conversation navigation retained; pagination stays reachable after scrolling; three pages read actual isolated API receipts and recheck changed source'
  );
  const exact = await context.request.get(
    `${origin}/api/v1/projects/${project.id}/workspace/executions?executionId=${ids[0]}`
  );
  assert.equal(exact.status(), 200);
  assert.deepEqual(
    (await exact.json()).executions.map((record) => record.id),
    [ids[0]]
  );
  const unauthorized = await browser.newContext();
  assert.equal(
    (
      await unauthorized.request.get(
        `${origin}/api/v1/projects/${project.id}/workspace/executions?executionId=${ids[0]}`
      )
    ).status(),
    401
  );
  await unauthorized.close();
  report.checks.push(
    'exact older receipt lookup and unauthenticated rejection use the real backend'
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await history.getByRole('button', { name: '较新记录' }).waitFor();
  assert.ok(await history.evaluate((element) => element.scrollWidth <= element.clientWidth + 1));
  await page.screenshot({
    path: join(evidence, 'execution-history-narrow.png'),
    animations: 'disabled'
  });
  assert.deepEqual(report.uiErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) {
    report.visibleText = (await page.locator('body').innerText()).slice(-5000);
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
