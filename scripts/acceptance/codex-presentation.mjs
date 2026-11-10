/** Isolated real host/session/UI with an explicit App Server protocol fixture. No real model. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const provider = process.argv.includes('--claude-code') ? 'claude-code' : 'codex';
const fixture = provider === 'codex' ? 'codex-host' : 'claude-host';
const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-codex-presentation-')));
const evidence = resolve(`.local/${provider}-presentation-acceptance`);
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const executable = join(root, 'codex-fixture');
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
await writeFile(
  executable,
  `#!/bin/sh\nexport KEECO_TEST_SCENARIO=presentation-ui\nexec ${quote(process.execPath)} ${quote(resolve(`tests/fixtures/${fixture}/server.mjs`))} "$@"\n`,
  { mode: 0o700 }
);
const key = randomBytes(32);
const config = configSchema.parse({
  server: { host: '127.0.0.1', port },
  personal: {
    dataRoot: join(root, 'data'),
    externalAgents: {
      [provider === 'codex' ? 'codex' : 'claudeCode']: {
        executable,
        home: join(root, 'profile'),
        workspaceRoot: join(root, 'work'),
        writable: false,
        timeoutMs: 30000,
        model: 'presentation'
      },
      [provider === 'codex' ? 'claudeCode' : 'codex']: null,
      opencode: null,
      zcode: null,
      workbuddy: null,
      'deepseek-harness': null,
      openclaw: null,
      'hermes-agent': null
    }
  },
  artifacts: { directory: join(root, 'attachments') },
  identity: {
    mode: 'local-default',
    localOrigin: origin,
    cookieName: `isolated_codex_${randomBytes(6).toString('hex')}`
  },
  dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
  logging: { level: 'error' }
});
const options = {
  admissionRuns: true,
  hostKey: {
    id: 'isolated-codex-presentation',
    state: async () => 'available',
    current: async () => ({ keyId: 'isolated', key }),
    historical: async () => null,
    close: async () => {}
  }
};
const report = {
  isolated: true,
  provider,
  simulatedProtocolPeer: true,
  realModel: false,
  checks: [],
  passed: false,
  cleaned: false
};
let host,
  browser,
  context,
  active = true,
  approvals;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(read, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('acceptance_timeout');
}
try {
  host = await startPersonalLocal(config, options);
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    extraHTTPHeaders: { origin }
  });
  const boot = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    headers: {
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(boot.status(), 200, await boot.text());
  const request = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { data });
    assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`);
    const result = await response.json();
    return result.data ?? result;
  };
  await request(`/api/v1/external-agents/${provider}/setup/connection`, {
    authMode: 'oauth',
    model: 'presentation'
  });
  const check = await request(`/api/v1/external-agents/${provider}/setup/check`, {});
  assert.equal(check.authentication, 'signed-in');
  const capabilities = await request('/api/v1/account/capability-authorizations');
  const cap = capabilities.capabilities.find((x) => x.id === `external.${provider}.run`);
  assert.ok(cap?.registered);
  await request('/api/v1/account/capability-settings', {
    capability: cap.id,
    enabled: true,
    revision: cap.settingsRevision
  });
  const draft = await request('/api/v1/session-drafts', {});
  const accepted = await request('/api/v1/session-inputs', {
    submissionToken: draft.submissionToken,
    kind: 'advance',
    text: `@${provider} 验证消息和工作步骤。`,
    externalAgent: provider
  });
  report.sessionId = accepted.sessionId;
  const runId = await until(
    async () => (await request(`/api/v1/sessions/${accepted.sessionId}`)).session.mainRunId
  );
  report.runId = runId;
  approvals = (async () => {
    while (active) {
      const { approvals } = await request(`/api/v1/runs/${runId}/approvals`);
      for (const approval of approvals.filter((x) => x.status === 'pending' && x.actionable)) {
        assert.equal(approval.capabilityId, `external.${provider}.run`);
        await request(`/api/v1/runs/${runId}/approvals/${approval.callId}`, {
          decision: 'approved',
          requestDigest: approval.requestDigest
        });
      }
      await sleep(150);
    }
  })();
  void approvals.catch(() => {});
  const items = async () =>
    (await request(`/api/v1/sessions/${accepted.sessionId}/items?limit=200`)).items;
  await until(async () =>
    (await items()).some((x) => x.kind === 'plan' && x.payload.steps?.[1]?.status === 'in_progress')
  );
  const live = await items();
  assert.equal(
    live.filter(
      (x) => x.payload.externalActivity?.itemRef === (provider === 'codex' ? 'cmd' : 'tool:cmd')
    ).length,
    1
  );
  assert.equal(
    live.find(
      (x) => x.payload.externalActivity?.itemRef === (provider === 'codex' ? 'cmd' : 'tool:cmd')
    ).payload.status,
    'running'
  );
  report.checks.push('live-plan-and-tool-before-terminal');
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(`${origin}/session/${accepted.sessionId}`, { waitUntil: 'domcontentloaded' });
  if (await page.getByRole('heading', { name: '欢迎使用 KeeCo', exact: true }).isVisible())
    await page.keyboard.press('Escape');
  await until(async () =>
    (await items()).some(
      (x) => x.payload.phase === 'final_answer' && x.payload.status === 'succeeded'
    )
  );
  await until(async () =>
    ['succeeded', 'failed', 'canceled'].includes(
      (await request(`/api/v1/runs/${runId}`)).run.status
    )
  );
  assert.equal((await request(`/api/v1/runs/${runId}`)).run.status, 'succeeded');
  active = false;
  await approvals;
  const finalText = '隔离验收完成，工作步骤和工具活动已保存。';
  await page.getByText(finalText, { exact: true }).waitFor();
  await page.getByText('处理中', { exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await page.getByText(finalText, { exact: true }).count(), 1);
  const toggle = page.locator('.sess-process-toggle').first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await page.getByText('运行隔离测试', { exact: true }).waitFor();
  assert.equal(await page.locator('.sess-plan li[data-status="completed"]').count(), 2);
  assert.equal(await page.locator('.sess-tool-call').count(), 3);
  await (
    provider === 'codex'
      ? page.locator('.sess-tool-call').first()
      : page.locator('.sess-tool-call').filter({ hasText: '读取文件' }).first()
  )
    .getByRole('button')
    .first()
    .click();
  await page.getByText('隔离测试通过', { exact: true }).waitFor();
  await (
    provider === 'codex'
      ? page.locator('.sess-tool-call').first()
      : page.locator('.sess-tool-call').filter({ hasText: '读取文件' }).first()
  )
    .getByRole('button')
    .first()
    .click();
  await page.screenshot({ path: join(evidence, 'desktop.png'), fullPage: true });
  const saved = (await items()).filter((x) => x.payload.externalActivity);
  assert.equal((await items()).filter((x) => x.kind === 'user_message').length, 1);
  assert.equal(saved.length, 6);
  assert.equal(saved.filter((x) => x.payload.phase === 'final_answer').length, 1);
  assert.ok(saved.every((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(x.itemId)));
  report.checks.push(
    'one-final-answer',
    'shared-plan-and-three-tools',
    'tool-output',
    'uuid-v7-presentation-identities'
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText(finalText, { exact: true }).waitFor();
  assert.deepEqual(
    (await items()).filter((x) => x.payload.externalActivity).map((x) => x.itemId),
    saved.map((x) => x.itemId)
  );
  report.checks.push('reload-stable-identities');
  await host.close();
  host = undefined;
  host = await startPersonalLocal(config, options);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText(finalText, { exact: true }).waitFor();
  assert.deepEqual(
    (await items()).filter((x) => x.payload.externalActivity).map((x) => x.itemId),
    saved.map((x) => x.itemId)
  );
  report.checks.push('host-restart-restores-all-items');
  await page.setViewportSize({ width: 390, height: 844 });
  const smallToggle = page.locator('.sess-process-toggle').first();
  if ((await smallToggle.getAttribute('aria-expanded')) !== 'true') await smallToggle.click();
  await page.getByText('运行隔离测试', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'narrow.png'), fullPage: true });
  assert.equal(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth
    ),
    false
  );
  report.checks.push('narrow-shared-timeline');
  const guest = await browser.newContext();
  assert.equal(
    (await guest.request.get(`${origin}/api/v1/sessions/${accepted.sessionId}/items`)).status(),
    401
  );
  await guest.close();
  assert.deepEqual(errors, []);
  report.checks.push('unauthenticated-read-denied', 'no-browser-errors');
  report.passed = true;
} catch (error) {
  report.failure = error.stack ?? String(error);
  process.exitCode = 1;
} finally {
  active = false;
  await approvals?.catch(() => {});
  await browser?.close();
  await host?.close();
  try {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    report.cleaned = true;
  } catch (error) {
    report.cleanupFailure = String(error);
    report.passed = false;
    process.exitCode = 1;
  }
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
