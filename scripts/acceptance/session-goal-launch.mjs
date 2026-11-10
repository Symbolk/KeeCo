/** Real shared composer -> isolated host -> deterministic HTTP model protocol. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-goal-launch-'));
const evidence = resolve('.local/session-goal-launch-acceptance');
await mkdir(evidence, { recursive: true });
const report = {
  isolated: true,
  realModel: false,
  modelProtocol: 'deterministic local HTTP fixture',
  checks: [],
  passed: false,
  cleaned: false
};
const calls = [];
let completionMode = false,
  completionStep = 0;
const completionObjective = '读取当前会话，并核对会话归属。';
const wire = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'fixture', object: 'model', owned_by: 'fixture' }] }));
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(404);
    res.end();
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = JSON.parse(Buffer.concat(chunks).toString());
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [
          { message: { role: 'assistant', content: '目标启动检查' }, finish_reason: 'stop' }
        ]
      })
    );
    return;
  }
  calls.push(body);
  const completionCalls = [
    {
      name: 'agent_capabilities',
      arguments: JSON.stringify({ names: ['session.current', 'agent.finish'] })
    },
    { name: 'session_current', arguments: '{}' },
    {
      name: 'agent_finish',
      arguments: JSON.stringify({
        status: 'completed',
        summary: '已核对当前会话。',
        goalCompletion: {
          objective: completionObjective,
          summary: '已读取当前会话及其项目归属。',
          criteria: [
            { requirement: '从当前会话服务读取实际归属信息', callIds: ['goal-completion-2'] }
          ]
        }
      })
    }
  ];
  const completionCall = completionMode ? completionCalls[completionStep++] : undefined;
  const delta = completionCall
    ? {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: `goal-completion-${completionStep}`,
            type: 'function',
            function: completionCall
          }
        ]
      }
    : { role: 'assistant', content: '已完成本轮隔离检查。' };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const entry of [
    {
      choices: [
        {
          index: 0,
          delta,
          finish_reason: null
        }
      ]
    },
    { choices: [{ index: 0, delta: {}, finish_reason: completionCall ? 'tool_calls' : 'stop' }] },
    { choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }
  ])
    res.write(
      `data: ${JSON.stringify({ id: 'goal-launch-fixture', object: 'chat.completion.chunk', ...entry })}\n\n`
    );
  res.end('data: [DONE]\n\n');
});
await new Promise((done) => wire.listen(0, '127.0.0.1', done));
const portReservation = createServer();
await new Promise((done) => portReservation.listen(0, '127.0.0.1', done));
const port = portReservation.address().port;
await new Promise((done) => portReservation.close(done));
const origin = `http://127.0.0.1:${port}`;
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
      identity: { mode: 'local-default', localOrigin: origin, cookieName: 'isolated_goal_launch' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'goal-launch',
        state: async () => 'available',
        current: async () => ({ keyId: 'goal-launch', key }),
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
  const get = async (path) => {
    const response = await context.request.get(`${origin}${path}`);
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  const provider = await post(
    '/api/v1/model-providers?scope=own',
    {
      providerKey: 'fixture',
      name: '目标隔离模型',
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
      name: { zh: '目标隔离模型' },
      upstreamModelId: 'fixture',
      protocol: 'openai.chat',
      contextLength: 100000,
      maxOutputTokens: 1024
    },
    201
  );
  await post('/api/self/v1/models/default', { defaultModelId: model.data.id });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  await page.goto(`${origin}/session`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '配置模型与执行偏好', exact: true }).click();
  await page.getByRole('menuitem', { name: /^模型/ }).click();
  await page.getByRole('button', { name: '目标隔离模型，个人供应商', exact: true }).click();
  await page
    .getByRole('menuitemradio', { name: '目标隔离模型，供应商：目标隔离模型', exact: true })
    .click();
  await page.keyboard.press('Escape');
  const configure = async () => {
    await page.getByRole('button', { name: /^任务方式：/ }).click();
    await page.getByRole('menuitemradio', { name: /^目标/ }).click();
    const modal = page.getByRole('dialog', { name: '目标预算' });
    await modal.getByLabel('最多续行次数', { exact: true }).fill('1');
    await modal.getByLabel('模型 Token 上限（可选）', { exact: true }).fill('200000');
    await page.screenshot({ path: join(evidence, 'goal-settings.png'), animations: 'disabled' });
    await modal.getByRole('button', { name: '使用目标方式', exact: true }).click();
    await page.getByRole('button', { name: '任务方式：目标', exact: true }).waitFor();
  };
  let sessionId;
  for (const [index, text] of ['从首页启动隔离目标', '在当前会话继续隔离目标'].entries()) {
    await configure();
    if (index === 0) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: '任务方式：目标', exact: true }).waitFor();
      report.checks.push('homepage goal selection and budget survive reload');
    }
    await page.getByRole('textbox').fill(text);
    const goalCreated = page.waitForResponse(
      (response) =>
        /\/sessions\/[^/]+\/goals$/.test(new URL(response.url()).pathname) &&
        response.request().method() === 'POST'
    );
    await page.getByRole('button', { name: '发送', exact: true }).click();
    const response = await goalCreated;
    assert.equal(response.status(), 201, await response.text());
    const { goal } = await response.json();
    sessionId = goal.sessionId;
    assert.equal(goal.quota.maxWakes, 1);
    assert.equal(goal.quota.maxTokens, 200000);
    assert.equal(goal.authorization.execution.modelId, model.data.id);
    await page.waitForURL(`**/session/${sessionId}`);
    const deadline = Date.now() + 20000;
    let inputs, latest;
    while (Date.now() < deadline) {
      inputs = await host.runtime.context.personalLocalSessions.admission.listInputs(
        { tenantId: goal.tenantId },
        sessionId
      );
      latest = (await get(`/api/v1/sessions/${sessionId}`)).session;
      if (
        latest.mainRunId &&
        (await host.runs.store.getRun(latest.mainRunId))?.status === 'succeeded' &&
        calls.length === index + 1
      )
        break;
      await new Promise((done) => setTimeout(done, 100));
    }
    assert.equal(calls.length, index + 1);
    assert.equal((await host.runs.store.getRun(latest.mainRunId))?.status, 'succeeded');
    const source = inputs.find((input) => input.id === (index === 0 ? inputs[0].id : inputs[2].id));
    assert.equal(source.kind, 'context');
    assert.equal(source.actorType, 'human');
    assert.equal(source.inputSeq, goal.authorization.sourceInputSeq);
    const wake = inputs.find(
      (input) => input.authorityCeiling?.goalContinuation?.goalId === goal.id
    );
    assert.equal(wake.kind, 'advance');
    assert.equal(wake.actorType, 'service');
    assert.equal(wake.authorityCeiling.executionOptions.taskMode, 'execute');
    const view = (await get(`/api/v1/sessions/${sessionId}/goals`)).goals.find(
      (entry) => entry.id === goal.id
    );
    assert.equal(view.status, 'budget_exhausted');
    assert.deepEqual(view.tokenUsage, {
      status: 'available',
      charged: 110,
      reserved: 0,
      remaining: 199890
    });
    assert.ok(JSON.stringify(calls[index].messages).includes(text));
    report.checks.push(
      `${index === 0 ? 'homepage' : 'session'} composer creates context then a budgeted wake with the selected model and authoritative usage`
    );
  }
  await page
    .locator('.sess-live-label')
    .filter({ hasText: '正在回复' })
    .waitFor({ state: 'hidden' });
  await page.getByRole('region', { name: '目标', exact: true }).nth(1).waitFor();
  assert.equal(await page.getByRole('region', { name: '计划', exact: true }).count(), 0);
  assert.equal(await page.getByText(/\[goal continuation/).count(), 0);
  report.checks.push(
    'goal status is distinct from plans and automatic wakes are not presented as user messages'
  );
  await page.screenshot({ path: join(evidence, 'goal-session.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '输入选项', exact: true }).click();
  await page.getByRole('button', { name: /^任务方式：/ }).click();
  await page.getByRole('menuitemradio', { name: /^目标/ }).click();
  const modal = page.getByRole('dialog', { name: '目标预算' });
  for (const field of await modal.locator('input').all()) {
    const bounds = await field.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391);
  }
  await page.screenshot({
    path: join(evidence, 'goal-settings-narrow.png'),
    animations: 'disabled'
  });
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  report.checks.push('shared budget dialog remains usable at 390px');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1512, height: 982 });
  await configure();
  // Revoke the selected model after the human context is accepted, before
  // goal creation reaches the host. The UI does not inject a refused result.
  let revoked = false;
  await page.route(/\/sessions\/[^/]+\/goals$/, async (route) => {
    if (!revoked && route.request().method() === 'POST') {
      revoked = true;
      await post(`/api/v1/models/update?scope=own&id=${model.data.id}`, { status: 'disabled' });
    }
    await route.continue();
  });
  await page.getByRole('textbox').fill('等待模型恢复后重试的目标');
  const refusedCreated = page.waitForResponse(
    (response) =>
      /\/sessions\/[^/]+\/goals$/.test(new URL(response.url()).pathname) &&
      response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const refusedResponse = await refusedCreated;
  assert.equal(refusedResponse.status(), 201, await refusedResponse.text());
  const refusedGoal = (await refusedResponse.json()).goal;
  await page.getByText('等待处理', { exact: true }).waitFor();
  const openGoals = async () => {
    await page.getByRole('button', { name: '会话操作', exact: true }).click();
    await page.getByRole('menuitem', { name: '目标与续行', exact: true }).click();
    await page.keyboard.press('Escape');
  };
  await openGoals();
  let pausedGoal = (await get(`/api/v1/sessions/${sessionId}/goals`)).goals.find(
    (entry) => entry.id === refusedGoal.id
  );
  assert.equal(pausedGoal.status, 'paused');
  assert.equal(pausedGoal.nextWake, null);
  assert.equal(pausedGoal.attention.reason, 'model_unavailable');
  assert.equal(calls.length, 2);
  assert.deepEqual(pausedGoal.tokenUsage, {
    status: 'available',
    charged: 0,
    reserved: 0,
    remaining: 200000
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openGoals();
  const card = page
    .getByRole('region', { name: '目标续行' })
    .locator('.sess-goal-card')
    .filter({ hasText: '等待模型恢复后重试的目标' });
  await card.getByText('等待处理', { exact: true }).waitFor();
  await card.getByText(/所选模型当前不可用或授权已变化/).waitFor();
  await page.screenshot({ path: join(evidence, 'goal-refused.png'), animations: 'disabled' });
  await post(`/api/v1/models/update?scope=own&id=${model.data.id}`, { status: 'enabled' });
  await card.getByRole('button', { name: '重试续行', exact: true }).click();
  const recoveryDeadline = Date.now() + 20000;
  let recovered;
  while (Date.now() < recoveryDeadline) {
    recovered = (await get(`/api/v1/sessions/${sessionId}/goals`)).goals.find(
      (entry) => entry.id === refusedGoal.id
    );
    if (recovered.tokenUsage?.charged === 110) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.equal(calls.length, 3);
  assert.equal(recovered.status, 'budget_exhausted');
  assert.equal(recovered.attention, null);
  assert.deepEqual(recovered.quota, pausedGoal.quota);
  assert.deepEqual(recovered.authorization, pausedGoal.authorization);
  assert.equal(recovered.tokenUsage.charged, 110);
  const recoveredInputs = await host.runtime.context.personalLocalSessions.admission.listInputs(
    { tenantId: refusedGoal.tenantId },
    sessionId
  );
  const recoveredWakes = recoveredInputs.filter(
    (input) => input.authorityCeiling?.goalContinuation?.goalId === refusedGoal.id
  );
  assert.equal(recoveredWakes.length, 1);
  assert.equal(recoveredWakes[0].authorityCeiling.goalContinuation.wake, 1);
  report.checks.push(
    'real model revocation pauses without a call or wake charge, survives reload, and explicit retry preserves consent and budget'
  );
  const authorizations = (await get('/api/v1/account/capability-authorizations')).capabilities;
  const completionTools = ['agent.capabilities', 'session.current', 'agent.finish'];
  const selected = authorizations.filter((entry) => completionTools.includes(entry.id));
  assert.equal(selected.length, completionTools.length);
  await post('/api/v1/account/capability-settings/batch', {
    enabled: true,
    items: selected.map((entry) => ({
      capability: entry.id,
      revision: entry.settingsRevision,
      definitionDigest: entry.definitionDigest
    }))
  });
  completionMode = true;
  const sourceCredential = await post('/api/v1/session-drafts', {}, 201);
  const source = await post('/api/v1/session-inputs', {
    submissionToken: sourceCredential.submissionToken,
    sessionId,
    kind: 'context',
    text: completionObjective
  });
  const completionCredential = await post('/api/v1/session-drafts', {}, 201);
  const { goal: completing } = await post(
    `/api/v1/sessions/${sessionId}/goals`,
    {
      creationToken: completionCredential.submissionToken,
      objective: completionObjective,
      sourceInput: { inputId: source.inputId, inputSeq: source.inputSeq },
      execution: {
        modelId: model.data.id,
        executionOptions: { taskMode: 'execute', approvalMode: 'on_demand' }
      },
      nextWake: new Date().toISOString(),
      quota: { maxWakes: 1, maxTokens: 200000, maxElapsedMs: 60000 }
    },
    201
  );
  let completed;
  // A new goal can observe the previous run before its settlement is projected.
  // The scheduler deliberately waits 30 seconds before retrying a busy session.
  const completionDeadline = Date.now() + 60000;
  while (Date.now() < completionDeadline) {
    completed = (await get(`/api/v1/sessions/${sessionId}/goals`)).goals.find(
      (entry) => entry.id === completing.id
    );
    if (completed.status === 'complete') break;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.equal(completed.status, 'complete', JSON.stringify(completed));
  assert.equal(completed.completion.kind, 'agent_reported');
  assert.equal(completed.completion.evidence[0].tool, 'session.current');
  assert.equal(completionStep, 4);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openGoals();
  const completedCard = page
    .getByRole('region', { name: '目标续行' })
    .locator('.sess-goal-card')
    .filter({ hasText: completionObjective });
  await completedCard.getByText('智能体报告完成', { exact: true }).waitFor();
  await completedCard.getByText('查看完成依据（1 项）', { exact: true }).click();
  await completedCard.getByText('从当前会话服务读取实际归属信息', { exact: true }).waitFor();
  await page.screenshot({
    path: join(evidence, 'goal-completion-report.png'),
    animations: 'disabled'
  });
  report.checks.push(
    'committed tool evidence completes the whole goal, survives reload and displays an agent report distinct from human confirmation'
  );
  assert.deepEqual(errors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) {
    report.visibleText = (await page.locator('body').innerText()).slice(-6000);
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
