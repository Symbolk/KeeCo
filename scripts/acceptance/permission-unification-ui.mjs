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
import { newEntityId } from '@keeco/ids';
import { verifySessionPermissionModes } from './session-permission-modes-ui.mjs';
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
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      staticRoot: resolve('dist/client'),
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
  const request = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.equal(
      response.status(),
      data === undefined ? 200 : 201,
      `${path}: ${await response.text()}`
    );
    return response.json();
  };
  const owner = await host.owners.current();
  const session = await request('/api/v1/sessions', {
    commandKey: newEntityId(),
    title: '审批记录验收'
  });
  const runId = newEntityId();
  await host.runs.store.submitRun({
    runId,
    taskId: newEntityId(),
    tenantId: owner.tenantId,
    workspaceId: 'default',
    authority: 'isolated-permission-activity',
    idempotencyKey: runId,
    idempotencyDigest: runId,
    prompt: '审批记录验收',
    tools: [],
    budget: { maxCalls: 1, maxAttemptsPerCall: 1, runDeadlineMs: null },
    history: null,
    binding: null,
    principal: null,
    executionKind: 'harness',
    now: new Date()
  });
  const db = host.runtime.context.sqliteDatabase;
  const decisionId = newEntityId();
  await db.query(
    `INSERT INTO tool_permission_decisions(
      id, owner_id, run_id, session_id, call_id, capability, executor_key, mode, rule,
      decision, created_at, evidence
    ) VALUES (?, ?, ?, ?, ?, 'session.resource.read', 'builtin:assistant',
      'on_demand', 'authority', 'deny', ?, 'isolated-permission-activity')`,
    [decisionId, owner.ownerId, runId, session.sessionId, newEntityId(), new Date().toISOString()]
  );
  const activityPath = '/api/v1/account/permission-activity?scope=all';
  const { capabilities } = await request(activityPath);
  const operation = capabilities.find((item) => item.id === 'session.resource.read');
  assert.ok(operation?.title, 'Session resource read must have a capability display name');
  const decisions = await request('/api/v1/account/permission-decisions');
  assert.ok(decisions.rows.some((row) => row.id === decisionId && row.decision === 'deny'));

  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/permission-control');
  const grants = page.getByRole('tabpanel', { name: '生效中的授权' });
  await grants.getByText('当前没有生效中的授权', { exact: true }).waitFor();
  await page.screenshot({
    path: join(evidence, 'permission-activity.png'),
    animations: 'disabled'
  });
  await grants.getByRole('button', { name: '查看记录', exact: true }).click();
  const recordsTab = page.getByRole('tab', { name: '记录', exact: true });
  const records = page.getByRole('tabpanel', { name: '记录', exact: true });
  const row = records.getByRole('row').filter({ hasText: operation.title });
  await row.getByText('拒绝执行', { exact: true }).waitFor();
  await page.reload();
  await row.getByText('拒绝执行', { exact: true }).waitFor();
  assert.equal(await recordsTab.getAttribute('aria-selected'), 'true');
  report.checks.push('persisted approval decision appears on reload, without an active task grant');

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await recordsTab.focus();
    assert.equal(await recordsTab.evaluate((element) => element === document.activeElement), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({
      path: join(evidence, `permission-records-${width}.png`),
      animations: 'disabled'
    });
  }
  report.checks.push('records and keyboard navigation fit 390px and 320px');

  const activityRoute = (url) => url.pathname === '/api/v1/account/permission-activity';
  await context.route(activityRoute, (route) =>
    route.fulfill({ status: 422, json: { error: { code: 'PERMISSION_ACTIVITY_READ_FAILED' } } })
  );
  await page.goto(origin + '/permission-control');
  const failure = page.getByRole('alert').filter({ hasText: '授权记录读取失败' });
  await failure.waitFor({ timeout: 45000 });
  await context.unroute(activityRoute);
  await failure.getByRole('button', { name: '重试', exact: true }).click();
  await grants.getByText('当前没有生效中的授权', { exact: true }).waitFor();
  report.checks.push('activity read failure allows a successful retry');
  await verifySessionPermissionModes(page, origin, evidence);
  report.checks.push(
    'default session approval mode persists and full access requires acknowledgement'
  );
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
