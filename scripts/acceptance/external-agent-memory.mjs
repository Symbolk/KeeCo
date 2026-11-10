/** Real isolated KeeCo/MCP/SQLite/UI; explicit simulated protocol peers, no real models. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-shared-memory-')));
const evidence = resolve('.local/external-agent-memory-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
const configs = {};
for (const [key, fixture] of [
  ['codex', 'codex-host'],
  ['claudeCode', 'claude-host']
]) {
  const executable = join(root, key);
  await writeFile(
    executable,
    `#!/bin/sh\nexport KEECO_TEST_SCENARIO=memory\nexec ${quote(process.execPath)} ${quote(resolve(`tests/fixtures/${fixture}/server.mjs`))} "$@"\n`,
    { mode: 0o700 }
  );
  configs[key] = {
    executable,
    home: join(root, key + '-profile'),
    workspaceRoot: join(root, key + '-work'),
    writable: false,
    timeoutMs: 90000,
    model: 'presentation'
  };
}
const config = configSchema.parse({
  server: { host: '127.0.0.1', port },
  personal: {
    dataRoot: join(root, 'data'),
    externalAgents: {
      ...configs,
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
    cookieName: `isolated_memory_${randomBytes(6).toString('hex')}`
  },
  dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
  logging: { level: 'error' }
});
const key = randomBytes(32);
const report = {
  isolated: true,
  simulatedProtocolPeers: true,
  realModel: false,
  checks: [],
  passed: false,
  cleaned: false
};
let host, browser;
const until = async (read) => {
  for (let n = 0; n < 450; n++) {
    const value = await read();
    if (value) return value;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('acceptance_timeout');
};
try {
  host = await startPersonalLocal(config, {
    admissionRuns: true,
    hostKey: {
      id: 'isolated-memory',
      state: async () => 'available',
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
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
  assert.equal(boot.status(), 200);
  const request = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { data });
    assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`);
    const json = await response.json();
    return json.data ?? json;
  };
  const me = await request('/api/v1/me');
  const scope = { kind: 'personal', id: me.accountId };
  const text = '隔离记忆：用中文汇报。';
  await request('/api/v1/memory/document', {
    scope,
    commandId: 'isolated-seed',
    memory: { text },
    enabled: true,
    private: true,
    expectedRevision: 0
  });
  for (const provider of ['codex', 'claude-code']) {
    await request(`/api/v1/external-agents/${provider}/setup/connection`, {
      authMode: provider === 'claude-code' ? 'api-key' : 'oauth',
      ...(provider === 'claude-code'
        ? { apiKey: 'isolated-nonsecret-wire-fixture', baseUrl: origin + '/never-contacted' }
        : {}),
      model: 'presentation'
    });
    assert.equal(
      (await request(`/api/v1/external-agents/${provider}/setup/check`, {})).authentication,
      provider === 'claude-code' ? 'configured' : 'signed-in'
    );
    const capabilities = await request('/api/v1/account/capability-authorizations');
    const cap = capabilities.capabilities.find((x) => x.id === `external.${provider}.run`);
    await request('/api/v1/account/capability-settings', {
      capability: cap.id,
      enabled: true,
      revision: cap.settingsRevision
    });
  }
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const document = () => request(`/api/v1/memory/document?kind=personal&id=${scope.id}`);
  async function task(provider, prompt, ui = false) {
    const baseline = (await document()).revision;
    const draft = await request('/api/v1/session-drafts', {});
    const accepted = await request('/api/v1/session-inputs', {
      submissionToken: draft.submissionToken,
      kind: 'advance',
      text: prompt,
      externalAgent: provider
    });
    const runId = await until(
      async () => (await request(`/api/v1/sessions/${accepted.sessionId}`)).session.mainRunId
    );
    const handled = [];
    if (ui) {
      await page.goto(`${origin}/session/${accepted.sessionId}`, { waitUntil: 'domcontentloaded' });
      if (await page.getByRole('heading', { name: '欢迎使用 KeeCo', exact: true }).isVisible())
        await page.keyboard.press('Escape');
    }
    await until(async () => {
      const { approvals } = await request(`/api/v1/runs/${runId}/approvals`);
      for (const approval of approvals.filter((x) => x.status === 'pending' && x.actionable)) {
        const isMemory = approval.capabilityId.includes('.memory.');
        const reading = approval.capabilityId.endsWith('.read');
        if (isMemory) {
          assert.equal(approval.arguments.scope, '个人记忆');
          assert.equal((await document()).revision, baseline);
          if ((reading && prompt.includes('CHANGE')) || (!reading && prompt.includes('CONFLICT')))
            await request('/api/v1/memory/document', {
              scope,
              commandId: `concurrent-${runId}`,
              memory: { text: '用户并发更新' },
              enabled: true,
              private: true,
              expectedRevision: baseline
            });
          if (!reading && prompt.includes('CANCEL')) {
            await request(`/api/v1/runs/${runId}/cancel`, {});
            handled.push(approval.capabilityId);
            continue;
          }
          if (ui) {
            if (reading) {
              assert.equal(await page.locator('.keeco-review-text').textContent(), text);
              await page.getByText(/内容可能发送到它使用的模型服务/).waitFor();
            } else {
              await page.getByRole('button', { name: '修改后，查看全文', exact: true }).waitFor();
              assert.equal(
                await page
                  .getByRole('button', { name: '修改前，查看全文', exact: true })
                  .locator('.keeco-review-text')
                  .textContent(),
                text
              );
            }
            await page.screenshot({
              animations: 'disabled',
              path: join(evidence, reading ? 'read-desktop.png' : 'write-desktop.png'),
              fullPage: true
            });
            if (reading) {
              await page.setViewportSize({ width: 390, height: 844 });
              assert.equal(
                await page.evaluate(
                  () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth
                ),
                false
              );
              await page.screenshot({
                animations: 'disabled',
                path: join(evidence, 'read-narrow.png'),
                fullPage: true
              });
              await page.setViewportSize({ width: 1440, height: 1000 });
            }
            await page.getByRole('button', { name: '仅本次允许', exact: true }).click();
          } else
            await request(`/api/v1/runs/${runId}/approvals/${approval.callId}`, {
              decision:
                prompt.includes('DENY') && !prompt.includes('CHANGE') ? 'rejected' : 'approved',
              requestDigest: approval.requestDigest
            });
        } else {
          assert.equal(approval.capabilityId, `external.${provider}.run`);
          await request(`/api/v1/runs/${runId}/approvals/${approval.callId}`, {
            decision: 'approved',
            requestDigest: approval.requestDigest
          });
        }
        handled.push(approval.capabilityId);
      }
      const { run } = await request(`/api/v1/runs/${runId}`);
      if (!['succeeded', 'failed', 'canceled'].includes(run.status)) return false;
      assert.equal(
        run.status,
        prompt.includes('CANCEL') ? 'canceled' : 'succeeded',
        JSON.stringify(run)
      );
      return true;
    });
    const items = (await request(`/api/v1/sessions/${accepted.sessionId}/items?limit=200`)).items;
    return { handled, items };
  }
  const first = await task('codex', 'WRITE 保存跨智能体协作约定', true);
  assert.equal(first.handled.filter((x) => x.endsWith('.memory.read')).length, 1);
  assert.equal(first.handled.filter((x) => x.endsWith('.memory.write')).length, 1);
  assert.equal((await document()).revision, 2);
  const second = await task('claude-code', 'READ 读取共享记忆');
  assert.match(JSON.stringify(second.items), /跨智能体协作约定：先运行检查，再汇报结果/);
  const denied = await task('claude-code', 'DENY 拒绝记忆读取');
  assert.match(JSON.stringify(denied.items), /读取已被拒绝/);
  assert.equal((await document()).revision, 2);
  const changed = await task('claude-code', 'DENY CHANGE 授权期间内容发生变化');
  assert.match(JSON.stringify(changed.items), /读取已被拒绝/);
  const conflict = await task('codex', 'WRITE CONFLICT 不覆盖并发更新');
  assert.match(JSON.stringify(conflict.items), /记忆版本冲突/);
  assert.equal((await document()).memory.text, '用户并发更新');
  assert.equal((await document()).revision, 4);
  report.checks.push(
    'read-change-invalidates-approval',
    'write-conflict-preserves-newer-version',
    'forged-scope-denied',
    'write-without-read-denied'
  );
  await task('codex', 'WRITE CANCEL 取消等待中的记忆写入');
  assert.equal((await document()).revision, 4);
  report.checks.push('cancel-before-write-preserves-memory');
  assert.deepEqual(errors, []);
  report.checks.push(
    'codex-approved-read-write',
    'retry-does-not-write-twice',
    'claude-reads-same-memory',
    'denial-does-not-disclose',
    'desktop-and-narrow-approval-preview',
    'no-browser-errors'
  );
  report.passed = true;
} catch (error) {
  report.failure = error.stack ?? String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
