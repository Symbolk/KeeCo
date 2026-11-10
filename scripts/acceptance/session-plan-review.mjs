/** Shared composer and proposal review on an isolated host with a deterministic model wire. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-plan-review-'));
const evidence = resolve('.local/session-plan-review-acceptance');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const proposal =
  '## 实施方案\n\n1. 读取项目约束与目标文件。\n2. 修正答案，保留导出名。\n3. 运行测试并核对真实文件差异。';
const report = { isolated: true, realModel: false, checks: [], passed: false, cleaned: false };
let host, browser, wireError;
const messages = [];
const wire = httpServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    res.writeHead(200, { 'content-type': body.stream ? 'text/event-stream' : 'application/json' });
    if (!body.stream) {
      res.end(
        JSON.stringify({
          choices: [
            { message: { role: 'assistant', content: '修正项目答案' }, finish_reason: 'stop' }
          ]
        })
      );
      return;
    }
    messages.push(body.messages);
    const text = JSON.stringify(body.messages).includes('用户已审阅的实施方案')
      ? '已收到确认，进入执行。'
      : proposal;
    for (const choice of [
      { index: 0, delta: { role: 'assistant', content: text }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: 'stop' }
    ])
      res.write(
        `data: ${JSON.stringify({ id: 'plan-wire', object: 'chat.completion.chunk', choices: [choice] })}\n\n`
      );
    res.end('data: [DONE]\n\n');
  } catch (error) {
    wireError = String(error);
    res.end();
  }
});
await new Promise((done) => wire.listen(0, '127.0.0.1', done));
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
      identity: { mode: 'local-default', localOrigin: origin, cookieName: 'isolated_plan_review' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'plan-review',
        state: async () => 'available',
        current: async () => ({ keyId: 'plan-review', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  const boot = await context.request.post(`${origin}/api/v1/auth/local-default`, {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(boot.status(), 200);
  const post = async (path, data, status = 200) => {
    const response = await context.request.post(`${origin}${path}`, { data });
    assert.equal(response.status(), status, await response.text());
    return response.json();
  };
  const provider = await post(
    '/api/v1/model-providers?scope=own',
    {
      providerKey: 'fixture',
      name: '方案隔离模型',
      baseUrl: `http://127.0.0.1:${wire.address().port}/v1`,
      apiKey: 'fixture-only'
    },
    201
  );
  const model = await post(
    '/api/v1/models?scope=own',
    {
      providerId: provider.data.id,
      modelId: 'fixture',
      name: { zh: '方案隔离模型' },
      upstreamModelId: 'fixture',
      protocol: 'openai.chat'
    },
    201
  );
  await post('/api/self/v1/models/default', { defaultModelId: model.data.id });
  const draft = await post('/api/v1/session-drafts', {}, 201);
  const accepted = await post(
    '/api/v1/session-inputs',
    {
      submissionToken: draft.submissionToken,
      kind: 'advance',
      text: '先整理修正项目答案的实施方案。',
      executionOptions: { taskMode: 'plan', approvalMode: 'on_demand' }
    },
    202
  );
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(`${origin}/session/${accepted.sessionId}`, { waitUntil: 'domcontentloaded' });
  const welcome = page.getByRole('heading', { name: '欢迎使用 KeeCo', exact: true });
  if (await welcome.isVisible()) await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '审阅实施方案', exact: true }).waitFor();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '审阅实施方案', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '实施方案', exact: true });
  await dialog.getByText('修正答案，保留导出名。', { exact: true }).waitFor();
  const settleDialog = async () => {
    await dialog.evaluate(async (element) => {
      await new Promise((done) =>
        globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done))
      );
      await Promise.all(
        element.ownerDocument
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
          .map((animation) => animation.finished.catch(() => {}))
      );
    });
    await page.waitForFunction(() => {
      const dialog = globalThis.document.querySelector('[role="dialog"][aria-modal="true"]');
      if (!dialog) return false;
      const bounds = dialog.getBoundingClientRect();
      return (
        Number(globalThis.getComputedStyle(dialog).opacity) === 1 &&
        bounds.width > 200 &&
        bounds.left >= 0 &&
        bounds.right <= globalThis.innerWidth &&
        bounds.top >= 0 &&
        bounds.bottom <= globalThis.innerHeight
      );
    });
  };
  await settleDialog();
  await page.screenshot({ path: join(evidence, 'plan-review.png'), animations: 'disabled' });
  report.checks.push(
    'completed Plan response survives reload and opens the exact persisted proposal in the shared review dialog'
  );
  await dialog.getByRole('button', { name: '继续完善方案', exact: true }).click();
  await page.getByRole('button', { name: '任务方式：计划', exact: true }).waitFor();
  assert.equal(messages.length, 1);
  report.checks.push('continue planning keeps Plan mode and does not start execution');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '审阅实施方案', exact: true }).click();
  await settleDialog();
  await page.screenshot({ path: join(evidence, 'plan-review-narrow.png'), animations: 'disabled' });
  report.checks.push('proposal and review actions remain inside the narrow viewport');
  await dialog.getByRole('button', { name: '按此方案执行', exact: true }).click();
  await page.getByText('已收到确认，进入执行。', { exact: true }).waitFor();
  await page.setViewportSize({ width: 1512, height: 982 });
  await page.getByRole('button', { name: '任务方式：执行', exact: true }).waitFor();
  const detail = await (
    await context.request.get(`${origin}/api/v1/sessions/${accepted.sessionId}`)
  ).json();
  assert.equal(detail.inputs.length, 2);
  assert.equal(detail.inputs.at(-1).taskMode, 'execute');
  const run = await host.runs.store.getRun(detail.session.mainRunId);
  assert.equal(run.input.sessionContext.executionOptions.approvalMode, 'on_demand');
  assert.equal(messages.length, 2);
  assert.ok(JSON.stringify(messages[1]).includes(proposal.replaceAll('\n', '\\n')));
  assert.equal(wireError, undefined);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(evidence, 'plan-execution.png'), animations: 'disabled' });
  report.checks.push(
    'approval admits one new input in the same conversation, carries the reviewed proposal and retains on-demand approval'
  );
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
  wire.closeAllConnections();
  await new Promise((done) => wire.close(done));
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
