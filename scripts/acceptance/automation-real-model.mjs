// Real model, natural-language session inputs, isolated personal-local data.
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
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  model: null,
  phases: [],
  approvals: [],
  calls: [],
  pageErrors: []
};
const persist = () =>
  writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(read, label, timeout = 240000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (provider && provider.calls.length > 80) throw Error('model_call_budget_exceeded');
    const result = await read();
    if (result) return result;
    await sleep(500);
  }
  throw Error('Timed out: ' + label);
}
let host, provider, vite, browser, page, sessionId, taskId;
try {
  provider = await openConnectedCodingModel('/Users/zhpeng/.keeco-dev', 'sophnet/qwen3.7-max', {
    maxOutputTokens: 4096
  });
  report.model = { id: provider.model.modelId, name: provider.model.name };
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
  const api = async (path, data) => {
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
    baseUrl: provider.baseUrl,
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
              assert.equal(args.task.name, name === 'one-shot' ? '真实单次验收' : '真实自动化验收');
              assert.equal(args.task.agentId, agent.id);
              assert.equal(args.task.schedule.timezone, 'Asia/Shanghai');
            } else {
              assert.equal(args.taskId, taskId);
              assert.ok(args.expectedDefinitionDigest);
              if (expected === 'automation.update')
                assert.equal(args.changes.name, '真实自动化已修改');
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
      const items = await api(`/api/v1/sessions/${sessionId}/items`);
      const answers = items.items
        .filter((item) => item.kind === 'agent_message' && item.payload?.runId === runId)
        .map((item) => item.payload);
      const calls = items.items
        .filter((item) => item.kind === 'call' && item.payload?.runId === runId)
        .map((item) => item.payload);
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
    if (expected) {
      assert.ok(totalApproved, `${name}: no approval for ${expected}`);
      assert.ok(
        modelTools.includes(expected.replaceAll('.', '_')),
        `${name}: model did not call ${expected}`
      );
    }
    if (name === 'query')
      assert.ok(
        modelTools.some((tool) =>
          ['automation_runs', 'automation_get', 'automation_list'].includes(tool)
        ),
        'query: model did not inspect real tasks or runs'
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

  const name = '真实自动化验收';
  const creation = `请创建名为“${name}”的自动化，使用已安装的“验收助手”，每周五 18:00（Asia/Shanghai）执行，任务内容是“用一句话总结本周工作”。不要发送到外部。`;
  await round('reject-create', creation, 'automation.create', 'rejected');
  assert.equal((await api('/api/v1/automation-tasks')).data.length, 0);
  await round('create', creation, 'automation.create');
  let task = (await api('/api/v1/automation-tasks')).data.find((value) => value.name === name);
  assert.ok(task);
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

  const due = new Date(Math.ceil((Date.now() + 240000) / 60000) * 60000);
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
  const once = (await api('/api/v1/automation-tasks')).data.find(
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
  const output = await api(`/api/v1/sessions/${occurrence.sessionId}/items`);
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
  await page.screenshot({ path: join(evidence, 'scheduled-session.png'), fullPage: true });
  await round('delete', '请删除“真实自动化已修改”，保留已有运行记录。', 'automation.delete');
  assert.ok(!(await api('/api/v1/automation-tasks')).data.some((value) => value.id === taskId));
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  process.exitCode = 1;
} finally {
  report.calls = provider?.calls ?? [];
  await browser?.close();
  await host?.close();
  await vite?.close();
  await provider?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await persist();
  console.log(JSON.stringify(report, null, 2));
}
