// Real model, natural-language session inputs, isolated personal-local data.
import { acceptancePath } from './acceptance-location.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { openConnectedCodingModel } from './connected-coding-model.ts';

const root = await mkdtemp(join(tmpdir(), 'keeco-automation-real-'));
const evidence = resolve('.local/automation-real-model');
await mkdir(evidence, { recursive: true });
const oneShotOnly = process.argv.includes('--one-shot');
const managementOnly = process.argv.includes('--management');
assert.ok(!(oneShotOnly && managementOnly));
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  mode: oneShotOnly ? 'one-shot' : managementOnly ? 'management' : 'full',
  model: null,
  phases: [],
  approvals: [],
  calls: [],
  contextAudit: [],
  pageErrors: []
};
const persist = () =>
  writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const stopped = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => stopped.abort(new Error(`acceptance_${signal.toLowerCase()}`)));
async function until(read, label, timeout = 240000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    stopped.signal.throwIfAborted();
    if (provider && provider.calls.length > 80) throw Error('model_call_budget_exceeded');
    const result = await read();
    if (result) return result;
    await sleep(500);
  }
  throw Error('Timed out: ' + label);
}
let host, provider, vite, browser, page, sessionId, taskId, expectedDue, api, relay;
let currentPhase = '';
let currentInputText = '';
try {
  provider = await openConnectedCodingModel(acceptancePath(), 'sophnet/qwen3.7-max', {
    maxOutputTokens: 4096
  });
  report.model = { id: provider.model.modelId, name: provider.model.name };
  // This isolated test uses synthetic messages only. The relay forwards the
  // provider stream unchanged while recording whether the current test input
  // is present in any user message; it never records request contents or headers.
  relay = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const input = JSON.parse(body.toString('utf8'));
      const includesCurrentInput =
        Boolean(currentInputText) &&
        (input.messages ?? [])
          .filter((message) => message.role === 'user')
          .some(({ content }) => {
            const userText =
              typeof content === 'string'
                ? content
                : Array.isArray(content)
                  ? content.map((part) => part.text ?? '').join('\n')
                  : '';
            return userText.includes(currentInputText);
          });
      report.contextAudit.push({
        phase: currentPhase,
        includesCurrentInput,
        hasTools: Boolean(input.tools?.length)
      });
      const upstream = await fetch(provider.baseUrl + '/chat/completions', {
        method: 'POST',
        headers: {
          authorization: request.headers.authorization ?? '',
          'content-type': 'application/json'
        },
        body
      });
      response.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json'
      });
      if (upstream.body) for await (const chunk of upstream.body) response.write(chunk);
      response.end();
    } catch {
      if (!response.headersSent) response.writeHead(502, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: 'acceptance_relay_failed' } }));
    }
  });
  await new Promise((done) => relay.listen(0, '127.0.0.1', done));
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
    cookieName = `automation_real_${randomBytes(6).toString('hex')}`,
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
        id: 'automation-real-test',
        state: async () => 'available',
        current: async () => ({ keyId: 'automation-real-test', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.accounts.localDefault({
    ip: null,
    userAgent: 'isolated-real-automation'
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const registered = await api('/api/v1/model-providers?scope=own', {
    providerKey: 'automation-real',
    name: '隔离验收模型',
    baseUrl: `http://127.0.0.1:${relay.address().port}/v1`,
    apiKey: provider.apiKey
  });
  const model = (
    await api('/api/v1/models?scope=own', {
      providerId: registered.data.id,
      modelId: 'automation-real',
      name: provider.model.name,
      upstreamModelId: 'automation-real',
      protocol: 'openai.chat'
    })
  ).data;
  await api(`/api/v1/models/update?scope=own&id=${model.id}`, {
    contextLength: provider.model.contextLength,
    maxOutputTokens: 4096,
    protocolCapabilities: {
      'openai.chat': {
        parameterProfile: {
          revision: 'automation-real-v1',
          controls: [],
          assistantReasoning:
            provider.model.reasoningReplayProtocol === 'assistant-reasoning-v1' ? 'replay' : 'omit'
        }
      }
    }
  });
  await api('/api/self/v1/models/default', { defaultModelId: model.id });
  const revision = await api(`/api/v1/models/${model.id}/publication-revisions`, {});
  const agent = await api('/api/v1/agents', {
    name: '验收助手',
    spec: {
      apiVersion: 'agent.tlaic.io/v1alpha1',
      kind: 'Agent',
      metadata: { key: 'automation-real-test', name: '验收助手' },
      instructions: { system: '根据任务内容给出简短、准确的答复。' },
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
  const { capabilities } = await api('/api/v1/account/capability-authorizations');
  const grants = capabilities.filter(
    (c) => c.id.startsWith('automation.') || c.id === 'agent.capabilities'
  );
  await api('/api/v1/account/capability-settings/batch', {
    enabled: true,
    items: grants.map((c) => ({
      capability: c.id,
      revision: c.settingsRevision,
      definitionDigest: c.definitionDigest
    }))
  });
  page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));

  async function round(name, text, expected, decision = 'approved') {
    currentPhase = name;
    currentInputText = text;
    console.log(JSON.stringify({ phase: name, status: 'running' }));
    const prior = sessionId ? (await api(`/api/v1/sessions/${sessionId}`)).session.mainRunId : null;
    const draft = await api('/api/v1/session-drafts', {});
    const submission = await api('/api/v1/session-inputs', {
      submissionToken: draft.submissionToken,
      kind: 'advance',
      text,
      ...(sessionId ? { sessionId } : {}),
      executionOptions: { approvalMode: 'on_demand' }
    });
    sessionId = submission.sessionId;
    let previous = prior,
      totalApproved = 0,
      followUps = 0;
    const allCalls = [];
    const startCall = provider.calls.length;
    while (true) {
      const runId = await until(async () => {
        const id = (await api(`/api/v1/sessions/${sessionId}`)).session.mainRunId;
        return id && id !== previous ? id : null;
      }, `${name}: admission`);
      previous = runId;
      const approvedCalls = new Set();
      let result;
      await until(
        async () => {
          const run = await host.runs.store.getRun(runId);
          const { approvals } = await api(`/api/v1/runs/${runId}/approvals`);
          for (const approval of approvals.filter(
            (item) => item.actionable && !approvedCalls.has(item.callId)
          )) {
            assert.equal(
              approval.capabilityId,
              expected,
              `unexpected approval in ${name}: ${approval.capabilityId}`
            );
            const args = approval.arguments;
            if (expected === 'automation.create') {
              if (decision === 'approved') {
                const existingTasks = (await api('/api/v1/automation-tasks')).data;
                assert.ok(
                  !existingTasks.some((value) => value.name === args.task.name),
                  `${name}: refusing duplicate creation`
                );
              }
              assert.equal(args.task.name, name === 'one-shot' ? '真实单次验收' : '真实自动化验收');
              assert.equal(args.task.agentId, agent.id);
              assert.equal(args.task.schedule.timezone, 'Asia/Shanghai');
              assert.notEqual(args.task.unattendedResearch, true);
              if (name === 'one-shot') {
                assert.equal(args.task.schedule.kind, 'once');
                assert.equal(Date.parse(args.task.schedule.runAt), expectedDue.getTime());
                assert.match(args.task.prompt, /验收完成/u);
              } else {
                assert.equal(args.task.schedule.kind, 'weekly');
                assert.equal(args.task.schedule.time, '18:00');
                assert.deepEqual(args.task.schedule.weekdays, [5]);
                assert.match(args.task.prompt, /总结.*本周/u);
              }
            } else {
              assert.equal(args.taskId, taskId);
              assert.ok(args.expectedDefinitionDigest);
              if (expected === 'automation.update') {
                assert.deepEqual(args.changes, { name: '真实自动化已修改' });
                await page.goto(origin + '/session/' + sessionId);
                const card = page.locator('.sess-dock-page[data-kind="approval"]');
                await card
                  .getByText('新名称：真实自动化已修改', { exact: true })
                  .waitFor({ timeout: 60000 });
                await page.screenshot({
                  path: join(evidence, 'approval-desktop.png'),
                  fullPage: true
                });
                await page.setViewportSize({ width: 390, height: 844 });
                await card.getByText('新名称：真实自动化已修改', { exact: true }).waitFor();
                await page.screenshot({
                  path: join(evidence, 'approval-mobile.png'),
                  fullPage: true
                });
                await page.setViewportSize({ width: 1440, height: 1000 });
              }
            }
            report.approvals.push({
              phase: name,
              capability: approval.capabilityId,
              decision,
              arguments: args
            });
            approvedCalls.add(approval.callId);
            await api(`/api/v1/runs/${runId}/approvals/${encodeURIComponent(approval.callId)}`, {
              decision,
              requestDigest: approval.requestDigest
            });
            await persist();
          }
          if (
            run?.status === 'failed' &&
            decision === 'rejected' &&
            approvedCalls.size > 0 &&
            /拒绝|未获批准|未批准/u.test(run.failure?.message ?? '')
          ) {
            result = run;
            return true;
          }
          if (['failed', 'canceled'].includes(run?.status))
            throw Error(`${name}: run ${run.status} ${JSON.stringify(run.failure)}`);
          if (run?.status === 'succeeded') {
            result = run;
            return true;
          }
          return false;
        },
        `${name}: completion`,
        300000
      );
      totalApproved += approvedCalls.size;
      const items = await api(`/api/v1/sessions/${sessionId}/items?limit=1000`);
      const answers = items.items
        .filter((item) => item.kind === 'agent_message' && item.payload?.runId === runId)
        .map((item) => item.payload);
      const calls = items.items
        .filter((item) => item.kind === 'call' && item.payload?.runId === runId)
        .map((item) => item.payload);
      allCalls.push(...calls);
      const questions = (await api(`/api/v1/sessions/${sessionId}/questions`)).questions.filter(
        (q) => q.status === 'asked'
      );
      report.phases.push({
        name,
        runId,
        calls,
        answers,
        questions,
        approved: approvedCalls.size,
        status: result.status
      });
      await persist();
      if (questions.length) {
        if (decision === 'rejected' && totalApproved > 0) {
          for (const question of questions) {
            await api(
              `/api/v1/sessions/${sessionId}/questions/${encodeURIComponent(question.questionId)}/answers`,
              { answer: '暂不创建。', followUp: false }
            );
          }
          break;
        }
        assert.equal(questions.length, 1, `${name}: ambiguous questions`);
        assert.ok(++followUps <= 2, `${name}: repeated clarification`);
        assert.match(
          questions[0].question,
          /确认|是否|可以|同意|继续/u,
          `${name}: unexpected question`
        );
        await api(
          `/api/v1/sessions/${sessionId}/questions/${encodeURIComponent(questions[0].questionId)}/answers`,
          { answer: '确认，按以上明确的配置继续。', followUp: true }
        );
        continue;
      }
      break;
    }
    const modelTools = provider.calls.slice(startCall).flatMap((call) => call.returnedTools ?? []);
    assert.ok(
      report.contextAudit.some(
        (entry) => entry.phase === name && entry.hasTools && entry.includesCurrentInput
      ),
      `${name}: current user message missing from model input`
    );
    if (expected) {
      assert.equal(totalApproved, 1, `${name}: expected one approval for ${expected}`);
      assert.ok(
        modelTools.includes(expected.replaceAll('.', '_')),
        `${name}: model did not call ${expected}`
      );
      assert.ok(
        allCalls.some(
          (call) =>
            call.tool === expected &&
            call.status === (decision === 'approved' ? 'succeeded' : 'failed')
        ),
        `${name}: missing tool receipt`
      );
    }
    if (name === 'query')
      assert.ok(
        modelTools.includes('automation_runs') &&
          allCalls.some((call) => call.tool === 'automation.runs' && call.status === 'succeeded'),
        'query: model did not retrieve actual run records'
      );
    console.log(
      JSON.stringify({
        phase: name,
        status: 'passed',
        modelTools,
        approvals: totalApproved,
        followUps
      })
    );
  }

  if (!oneShotOnly) {
    const name = '真实自动化验收';
    const creation = `请创建名为“${name}”的自动化，使用已安装的“验收助手”，每周五 18:00（Asia/Shanghai）执行，任务内容是“用一句话总结本周工作”。不要发送到外部。`;
    await round('reject-create', creation, 'automation.create', 'rejected');
    assert.equal((await api('/api/v1/automation-tasks')).data.length, 0);
    await round('create', creation, 'automation.create');
    let task = (await api('/api/v1/automation-tasks')).data.find((value) => value.name === name);
    assert.ok(task);
    assert.equal(
      (await api('/api/v1/automation-tasks')).data.length,
      1,
      'create must not duplicate tasks'
    );
    taskId = task.id;
    assert.deepEqual(
      {
        kind: task.schedule.kind,
        time: task.schedule.time,
        weekdays: task.schedule.weekdays,
        timezone: task.schedule.timezone,
        enabled: task.enabled
      },
      { kind: 'weekly', time: '18:00', weekdays: [5], timezone: 'Asia/Shanghai', enabled: true }
    );
    await round(
      'update',
      `请把“${name}”改名为“真实自动化已修改”，其他设置不变。`,
      'automation.update'
    );
    task = await api('/api/v1/automation-tasks/detail?id=' + taskId);
    assert.equal(task.name, '真实自动化已修改');
    await round('pause', '请暂停“真实自动化已修改”。', 'automation.pause');
    assert.equal((await api('/api/v1/automation-tasks/detail?id=' + taskId)).enabled, false);
    await round('resume', '请恢复“真实自动化已修改”。', 'automation.resume');
    assert.equal((await api('/api/v1/automation-tasks/detail?id=' + taskId)).enabled, true);
    await round('query', '请查看“真实自动化已修改”的运行记录，如实告诉我是否运行过。', null);
  }

  let once;
  if (!managementOnly) {
    const due = new Date(Math.ceil((Date.now() + 240000) / 60000) * 60000);
    expectedDue = due;
    const local = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).format(due);
    await round(
      'one-shot',
      `请创建名为“真实单次验收”的单次自动化，使用“验收助手”，在北京时间 ${local} 执行一次。执行时只回复“验收完成：自动化真实模型已运行”，不使用外部服务。`,
      'automation.create'
    );
    once = (await api('/api/v1/automation-tasks')).data.find(
      (value) => value.name === '真实单次验收'
    );
    assert.ok(once);
    assert.equal(once.schedule.kind, 'once');
    assert.equal(new Date(once.schedule.runAt).getTime(), due.getTime());
    console.log(
      JSON.stringify({ phase: 'scheduled-execution', status: 'waiting', dueAt: due.toISOString() })
    );
    const occurrence = await until(
      async () => {
        const runs = (await api('/api/v1/automation-runs?taskId=' + once.id)).data;
        const failed = runs.find((run) => run.status === 'failed');
        if (failed) throw Error('scheduled execution failed: ' + JSON.stringify(failed));
        return runs.find((run) => run.status === 'succeeded');
      },
      'scheduled real execution',
      480000
    );
    assert.ok(occurrence.sessionId);
    const output = await api(`/api/v1/sessions/${occurrence.sessionId}/items?limit=1000`);
    const messages = output.items
      .filter((item) => item.kind === 'agent_message')
      .map((item) => item.payload);
    assert.ok(JSON.stringify(messages).includes('验收完成'), 'scheduled real model answer missing');
    report.phases.push({
      name: 'scheduled-execution',
      status: 'passed',
      dueAt: due.toISOString(),
      run: occurrence,
      messages
    });
    await page.goto(origin + '/automations?tab=runs&taskId=' + once.id);
    await page.getByRole('button', { name: '打开会话', exact: true }).click();
    await until(
      () => page.url().endsWith('/session/' + occurrence.sessionId),
      'result session',
      30000
    );
    await page
      .getByText('验收完成：自动化真实模型已运行', { exact: false })
      .first()
      .waitFor({ timeout: 60000 });
    // The session can briefly expose its cached text before the lazy-loaded
    // route switches to its opening state. Capture only the settled view.
    await page.waitForTimeout(1000);
    await page.getByText('正在打开…', { exact: true }).waitFor({ state: 'hidden', timeout: 60000 });
    await page
      .getByText('验收完成：自动化真实模型已运行', { exact: false })
      .first()
      .waitFor({ state: 'visible', timeout: 60000 });
    await page.screenshot({ path: join(evidence, 'scheduled-session.png'), fullPage: true });
    if (oneShotOnly) taskId = once.id;
  }
  await round(
    'delete',
    oneShotOnly
      ? '请删除“真实单次验收”，保留已有运行记录。'
      : '请删除“真实自动化已修改”，保留已有运行记录。',
    'automation.delete'
  );
  assert.ok(!(await api('/api/v1/automation-tasks')).data.some((value) => value.id === taskId));
  if (oneShotOnly)
    assert.equal((await api('/api/v1/automation-runs?taskId=' + once.id)).data.length, 1);
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  if (api && sessionId) {
    try {
      report.failureTasks = (await api('/api/v1/automation-tasks')).data;
      report.failureItems = (await api(`/api/v1/sessions/${sessionId}/items?limit=1000`)).items;
    } catch {
      /* Preserve the original error if the isolated host is unavailable. */
    }
  }
  process.exitCode = 1;
} finally {
  report.calls = provider?.calls ?? [];
  await browser?.close();
  await host?.close();
  await vite?.close();
  if (relay) {
    relay.closeAllConnections();
    await new Promise((done) => relay.close(done));
  }
  await provider?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await persist();
  console.log(JSON.stringify(report, null, 2));
}
