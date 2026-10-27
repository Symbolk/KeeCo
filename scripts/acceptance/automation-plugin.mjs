/* global document, innerWidth */
// Full personal-local automation UI and Session tool pipeline; disposable data and model protocol peer.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-automation-fullflow-'));
const evidence = resolve('.local/automation-plugin');
await mkdir(evidence, { recursive: true });
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  realModel: false,
  checks: [],
  approvals: [],
  pageErrors: []
};
let host, browser, vite, wire, page, plan;
let sequence = 0;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (read, label, timeout = 30000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await wait(100);
  }
  throw new Error('Timed out: ' + label);
};
try {
  wire = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (!body.stream) {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          choices: [
            { message: { role: 'assistant', content: '自动化验收' }, finish_reason: 'stop' }
          ]
        })
      );
      return;
    }
    if (plan)
      (report.modelTrace ??= []).push({
        operation: plan.operation,
        tools: (body.tools ?? []).map((t) => ({
          name: t.function.name,
          description: t.function.description?.slice(0, 100)
        })),
        messages: body.messages
      });
    const target =
      plan &&
      (body.tools ?? []).find((tool) => tool.function.name === plan.operation.replaceAll('.', '_'));
    const discover = (body.tools ?? []).find((tool) => tool.function.name === 'agent_capabilities');
    const completed =
      plan &&
      (body.messages ?? []).some(
        (message) => message.role === 'tool' && message.tool_call_id === plan.id
      );
    const call =
      plan && !completed
        ? target
          ? { name: target.function.name, arguments: JSON.stringify(plan.args) }
          : discover
            ? {
                name: discover.function.name,
                arguments: JSON.stringify({ names: [plan.operation] })
              }
            : null
        : null;
    const delta = call
      ? {
          tool_calls: [
            {
              index: 0,
              id: target ? plan.id : plan.id + '-discover',
              type: 'function',
              function: call
            }
          ]
        }
      : { content: '已核对任务结果。' };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 15, total_tokens: 45 } })}\n\ndata: [DONE]\n\n`
    );
  });
  await new Promise((done) => wire.listen(0, '127.0.0.1', done));
  vite = await createViteServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite'),
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }
  });
  await vite.listen();
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`,
    cookieName = `automation_${randomBytes(6).toString('hex')}`,
    key = randomBytes(32);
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
      identity: { mode: 'local-default', localOrigin: origin, cookieName },
      logging: { level: 'silent' },
      dev: { ui: { upstream: vite.resolvedUrls.local[0].replace(/\/$/, '') } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'automation-test',
        state: async () => 'available',
        current: async () => ({ keyId: 'automation-test', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-automation' });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const provider = await api('/api/v1/model-providers?scope=own', {
    providerKey: 'automation-test',
    name: '隔离模型',
    baseUrl: `http://127.0.0.1:${wire.address().port}/v1`,
    apiKey: 'fixture-only'
  });
  const model = await api('/api/v1/models?scope=own', {
    providerId: provider.data.id,
    modelId: 'fixture',
    name: '隔离模型',
    upstreamModelId: 'fixture',
    protocol: 'openai.chat'
  });
  await api('/api/self/v1/models/default', { defaultModelId: model.data.id });
  const revision = await api(`/api/v1/models/${model.data.id}/publication-revisions`, {});
  const agent = await api('/api/v1/agents', {
    name: '汇总助手',
    spec: {
      apiVersion: 'agent.tlaic.io/v1alpha1',
      kind: 'Agent',
      metadata: { key: 'automation-test', name: '汇总助手' },
      instructions: { system: '读取用户输入并提供简短结果。' },
      executionRequirements: {
        deploymentTarget: 'platform',
        networkPolicy: 'isolated',
        sandboxProvider: ''
      },
      dependencyRequirements: [
        { id: 'language', kind: 'model', revisionDigest: revision.revisionDigest }
      ]
    }
  });
  const built = await api(`/api/v1/agents/candidates/build?agentId=${agent.id}`, {
    expectedDraftVersion: 1
  });
  const admitted = await api(
    `/api/v1/agents/candidates/admission-decisions?agentId=${agent.id}&candidateId=${built.candidate.id}`,
    {}
  );
  await api('/api/v1/agents/personal-use-activation', {
    agentId: agent.id,
    revisionId: admitted.revision.id
  });
  const permissions = await api('/api/v1/account/capability-authorizations');
  const capabilities = permissions.capabilities.filter(
    (c) => c.id.startsWith('automation.') || c.id === 'agent.capabilities'
  );
  await api('/api/v1/account/capability-settings/batch', {
    enabled: true,
    items: capabilities.map((c) => ({
      capability: c.id,
      revision: c.settingsRevision,
      definitionDigest: c.definitionDigest
    }))
  });
  assert.ok(
    capabilities.some((c) => c.id === 'automation.update'),
    'management tools discoverable'
  );
  page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/automations/new');
  await page.getByRole('textbox', { name: '任务名称', exact: true }).fill('手动日报');
  await page.getByRole('textbox', { name: '任务描述', exact: true }).fill('汇总当天任务');
  let loseResponse = true,
    loseReceipt = true;
  const createKeys = [];
  await page.route('**/api/v1/automation-tasks', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    createKeys.push(route.request().postDataJSON().idempotencyKey);
    if (!loseResponse) return route.continue();
    loseResponse = false;
    await route.fetch();
    await route.abort('failed');
  });
  await page.route('**/api/v1/automation-tasks/write-result?*', (route) =>
    loseReceipt ? route.abort('failed') : route.continue()
  );
  await page.getByRole('button', { name: '创建任务', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: '保存结果尚未确认' }).waitFor();
  assert.ok(await page.getByRole('textbox', { name: '任务名称', exact: true }).isDisabled());
  loseReceipt = false;
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await until(async () => !page.url().includes('/new'), 'save retry');
  assert.equal(createKeys.length, 2);
  assert.equal(createKeys[0], createKeys[1]);
  let manual = await until(
    async () => (await api('/api/v1/automation-tasks')).data.find((t) => t.name === '手动日报'),
    'manual create'
  );
  assert.match(manual.id, /^[0-9a-f-]{36}$/);
  assert.equal(manual.permission, 'request_approval');
  await page.screenshot({ path: join(evidence, 'tasks-desktop.png'), fullPage: true });
  report.checks.push('manual_create_persists_backend_identity_and_approval_mode');
  await page.getByRole('switch', { name: '暂停 手动日报', exact: true }).click();
  await until(
    async () => !(await api('/api/v1/automation-tasks/detail?id=' + manual.id)).enabled,
    'manual pause'
  );
  await page.getByRole('switch', { name: '开启 手动日报', exact: true }).click();
  await until(
    async () => (await api('/api/v1/automation-tasks/detail?id=' + manual.id)).enabled,
    'manual resume'
  );
  report.checks.push('lost_response_retries_same_receipt_without_duplicate_and_preserves_form');
  const runTool = async (operation, args, decision = 'approved') => {
    plan = { operation, args, id: `automation-acceptance-${++sequence}` };
    const draft = await api('/api/v1/session-drafts', {});
    const submitted = await api('/api/v1/session-inputs', {
      submissionToken: draft.submissionToken,
      kind: 'advance',
      text: `请执行本次已选定的${operation}操作，并核对结果。`,
      executionOptions: { approvalMode: 'on_demand' }
    });
    let approvalCount = 0,
      finalRun;
    await until(
      async () => {
        const session = await api(`/api/v1/sessions/${submitted.sessionId}`);
        const id = session.session.mainRunId;
        if (!id) return false;
        const run = await host.runs.store.getRun(id);
        if (!run) return false;
        const { approvals } = await api(`/api/v1/runs/${id}/approvals`);
        for (const approval of approvals.filter((item) => item.actionable)) {
          assert.equal(
            approval.capabilityId,
            operation,
            'only approve the requested fixture operation'
          );
          if (operation === 'automation.create' && decision === 'rejected')
            assert.equal((await api('/api/v1/automation-tasks')).data.length, 1);
          report.approvals.push({ operation, decision });
          approvalCount++;
          await api(`/api/v1/runs/${id}/approvals/${encodeURIComponent(approval.callId)}`, {
            decision,
            requestDigest: approval.requestDigest
          });
        }
        if (['succeeded', 'failed', 'canceled'].includes(run.status)) {
          finalRun = run;
          return true;
        }
        return false;
      },
      operation,
      45000
    );
    if (
      ['create', 'update', 'pause', 'resume', 'delete'].some(
        (name) => operation === 'automation.' + name
      )
    )
      assert.ok(approvalCount > 0, operation + ' requires approval');
    assert.equal(finalRun.status, 'succeeded', JSON.stringify(finalRun.failure));
    plan = undefined;
    return submitted.sessionId;
  };
  const proposed = {
    name: '会话周报',
    prompt: '汇总过去七天',
    agentId: agent.id,
    schedule: { kind: 'weekly', weekdays: [5], time: '18:00', timezone: 'Asia/Shanghai' }
  };
  await runTool('automation.create', { task: proposed }, 'rejected');
  assert.equal((await api('/api/v1/automation-tasks')).data.length, 1);
  await runTool('automation.guide', {});
  await runTool('automation.catalog', {});
  await runTool('automation.list', {});
  const createdSession = await runTool('automation.create', { task: proposed });
  let task = (await api('/api/v1/automation-tasks')).data.find((t) => t.name === proposed.name);
  assert.ok(task, 'conversation task persisted');
  await runTool('automation.get', { taskId: task.id });
  await runTool('automation.update', {
    taskId: task.id,
    expectedDefinitionDigest: task.definitionDigest,
    changes: { name: '会话更新后的周报' }
  });
  task = await api('/api/v1/automation-tasks/detail?id=' + task.id);
  assert.equal(task.name, '会话更新后的周报');
  const target = { taskId: task.id, expectedDefinitionDigest: task.definitionDigest };
  await runTool('automation.pause', target);
  assert.equal((await api('/api/v1/automation-tasks/detail?id=' + task.id)).enabled, false);
  await runTool('automation.resume', target);
  assert.equal((await api('/api/v1/automation-tasks/detail?id=' + task.id)).enabled, true);
  await runTool('automation.runs', { taskId: task.id });
  await page.goto(origin + '/automations/edit?id=' + task.id);
  await page.getByRole('textbox', { name: '任务名称', exact: true }).fill('手动修改会话任务');
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  task = await until(async () => {
    const value = await api('/api/v1/automation-tasks/detail?id=' + task.id);
    return value.name === '手动修改会话任务' && value;
  }, 'manual edit conversation task');
  report.checks.push(
    'conversation_discovery_create_reject_approve_get_update_pause_resume_runs_and_manual_edit'
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/automations');
  await page.getByRole('searchbox', { name: '搜索已安排任务' }).fill('手动日报');
  await until(
    async () => (await page.locator('.automation-task-row').count()) === 1,
    'search filters task rows'
  );
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement !== document.body));
  await page.screenshot({ path: join(evidence, 'tasks-mobile.png'), fullPage: true });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2),
    'no horizontal overflow'
  );
  await runTool('automation.delete', {
    taskId: task.id,
    expectedDefinitionDigest: task.definitionDigest
  });
  assert.equal((await api('/api/v1/automation-tasks')).data.length, 1);
  await page.goto(origin + '/session/' + createdSession);
  await page.screenshot({ path: join(evidence, 'session-mobile.png'), fullPage: true });
  report.checks.push('conversation_delete_preserves_other_tasks_and_mobile_keyboard_layout');
  const scheduled = await api('/api/v1/automation-tasks', {
    name: '定时执行验收',
    prompt: '简短汇总当前任务',
    agentId: agent.id,
    permission: 'request_approval',
    schedule: {
      kind: 'once',
      runAt: new Date(Date.now() + 3000).toISOString(),
      timezone: 'Asia/Shanghai'
    },
    enabled: true
  });
  const occurrence = await until(
    async () =>
      (await api('/api/v1/automation-runs?taskId=' + scheduled.id)).data.find(
        (run) => run.status === 'succeeded'
      ),
    'scheduled occurrence succeeds',
    60000
  );
  assert.ok(occurrence.sessionId);
  await page.goto(origin + '/automations?tab=runs&taskId=' + scheduled.id);
  await page.getByRole('button', { name: '打开会话', exact: true }).click();
  await until(
    async () => page.url().endsWith('/session/' + occurrence.sessionId),
    'scheduled result session'
  );
  report.checks.push('timer_dispatch_persists_run_and_opens_shared_session_result');
  await page.goto(origin + '/automations');
  await page.getByRole('button', { name: '删除 定时执行验收', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  await until(
    async () =>
      !(await api('/api/v1/automation-tasks')).data.some((task) => task.id === scheduled.id),
    'manual delete'
  );
  assert.equal((await api('/api/v1/automation-runs?taskId=' + scheduled.id)).data.length, 1);
  report.checks.push('manual_pause_resume_delete_and_retained_history');
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await vite?.close();
  if (wire) await new Promise((done) => wire.close(done));
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, modelTrace: undefined }, null, 2));
}
