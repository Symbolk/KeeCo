/** Real configured model → shipped AppWeave → native capture/context/skill pipeline → installed generated App.
 * Test website, SQLite, attachments and cookies are isolated. No simulated model output. */
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
type Permission = { id: string; settingsRevision: number; definitionDigest: string };
type Resource = { resourceId: string };
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { openConnectedCodingModel } from './connected-coding-model.js';

const evidence = resolve(process.argv[2] ?? '.local/appweave/session-acceptance');
const root = await mkdtemp(join(tmpdir(), 'keeco-appweave-real-'));
const required = (key: string) => {
  const value = process.env[key];
  if (!value) throw Error(`Set ${key}`);
  return resolve(value);
};
const requests: string[] = [];
let itemName = '织语验收条目';
const website = createServer((req, res) => {
  if (req.url === '/api/items') {
    requests.push(req.headers.cookie ?? '');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ items: [{ id: 'fixture-item-001', name: itemName }] }));
  } else {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(
      '<!doctype html><title>织语验收系统</title><h1>条目列表</h1><button id="load">查询条目</button><pre id="items"></pre><script>const load=()=>fetch("/api/items").then(r=>r.json()).then(x=>document.querySelector("#items").textContent=JSON.stringify(x));document.querySelector("#load").onclick=load;setInterval(load,400);</script>'
    );
  }
});
await new Promise<void>((resolve) => website.listen(0, '127.0.0.1', resolve));
const port = (website.address() as { port: number }).port;
const origin = `http://127.0.0.1:${port}`;
const upstreamRoot = required('APPWEAVE_UPSTREAM_ROOT');
const upstreamSeal = createHash('sha256')
  .update(await readFile(join(upstreamRoot, 'keeco-source-seal.json')))
  .digest('hex');
await mkdir(evidence, { recursive: true });
const report: Record<string, unknown> = { passed: false, isolated: true, root };
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
let provider: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
try {
  provider = await openConnectedCodingModel(
    required('ACCEPTANCE_CONNECTED_DATA_ROOT'),
    process.env.ACCEPTANCE_MODEL_ID,
    {
      maxOutputTokens: 8192,
      requireContextLength: false,
      ...(process.env.ACCEPTANCE_CONTROL_ROOT
        ? { controlRoot: required('ACCEPTANCE_CONTROL_ROOT') }
        : {})
    }
  );
  report.model = provider.model.name;
  report.calls = provider.calls;
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      browserUse: {
        launchRoot: join(root, 'browser'),
        headless: true,
        devServices: [{ host: '127.0.0.1', port, label: 'isolated AppWeave website' }]
      },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_appweave'
      },
      logging: { level: 'info' }
    }),
    {
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      appweaveToolchain: { upstreamRoot, upstreamSeal },
      hostKey: {
        id: 'isolated-appweave',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-appweave', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  console.log('APPWEAVE_ACCEPTANCE host ready');
  const boot = await host.owners.bootstrap({
    ip: '127.0.0.1',
    userAgent: 'isolated-appweave-acceptance'
  });
  const headers = {
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
    cookie: `isolated_appweave=${boot.token}`
  };
  const api = async <T = unknown>(url: string, payload?: object, expected = 200): Promise<T> => {
    const response = await host!.app.inject({
      url,
      headers,
      ...(payload ? { method: 'POST', payload } : { method: 'GET' })
    });
    assert.equal(response.statusCode, expected, `${url}: ${response.body}`);
    return response.json();
  };
  const supplied = await api<{ data: { id: string } }>(
    '/api/v1/model-providers?scope=own',
    {
      providerKey: 'isolated-appweave',
      name: 'AppWeave real acceptance',
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey
    },
    201
  );
  const model = await api<{ data: { id: string } }>(
    '/api/v1/models?scope=own',
    {
      providerId: supplied.data.id,
      modelId: 'isolated-appweave',
      upstreamModelId: 'isolated-appweave',
      name: provider.model.name,
      protocol: 'openai.chat'
    },
    201
  );
  await api(`/api/v1/models/update?scope=own&id=${model.data.id}`, {
    contextLength: provider.model.contextLength,
    maxOutputTokens: 8192,
    protocolCapabilities: {
      'openai.chat': {
        parameterProfile: {
          revision: 'appweave-real-v1',
          controls: [],
          assistantReasoning:
            provider.model.reasoningReplayProtocol === 'assistant-reasoning-v1' ? 'replay' : 'omit'
        }
      }
    }
  });
  await api('/api/self/v1/models/default', { defaultModelId: model.data.id });
  const grant = async (appId: string, ids?: string[]) => {
    const path = `/api/v1/applications/${appId}/permissions`;
    const snapshot = await api<{ capabilities: Permission[] }>(path);
    for (const row of snapshot.capabilities.filter((r) => !ids || ids.includes(r.id)))
      await api(`${path}/mode`, {
        capability: row.id,
        mode: 'allow',
        revision: row.settingsRevision,
        definitionDigest: row.definitionDigest
      });
  };
  const apps = host.runtime.context.appStore.applications;
  const current = (await host.owners.current())!;
  const owner = { kind: 'local-owner' as const, id: current.ownerId };
  const sessions = await host.runtime.context.appStore.sessionsHost!.admitted();
  assert(sessions);
  await grant(sessions.plan.itemId, [
    'sessions.read',
    'sessions.create',
    'sessions.send',
    'sessions.manage'
  ]);
  const selection = async (key: string) => {
    const item = (await apps.catalog.list(owner)).find((row) => row.key === key);
    assert(item, `App ${key}`);
    const install = (await apps.installations.list(owner)).find(
      (row) => row.appId === item.id && row.observedState === 'ready'
    );
    if (!install)
      throw Error(`No ready ${key}: ${JSON.stringify(await apps.installations.list(owner))}`);
    const capabilities = await apps.capabilities(owner, install.id, 'session');
    assert(capabilities.length);
    const permissions = await api<{ capabilities: Permission[] }>(
      '/api/v1/account/capability-authorizations'
    );
    for (const capability of capabilities.filter((row) => row.kind !== 'instruction')) {
      const row = permissions.capabilities.find((row) => row.id === `app.${capability.id}`);
      assert(row, 'prepared App capability policy');
      await api('/api/v1/account/capability-settings/mode', {
        capability: row.id,
        mode: 'allow',
        revision: row.settingsRevision,
        definitionDigest: row.definitionDigest
      });
    }
    return {
      installationId: install.id,
      revisionId: capabilities[0]!.installationRevisionId,
      capabilityIds: capabilities.map((row) => row.id)
    };
  };
  const weave = await selection('lingji.appweave');
  report.appweave = weave;
  let sessionId: string | undefined;
  let lastRunId: string | null = null;
  const run = async (text: string, applications: { capabilityIds: string[] }[]) => {
    console.log('APPWEAVE_ACCEPTANCE data host', {
      getter: Boolean(host!.runtime.context.get('dataApplicationHost')),
      property: Boolean(host!.runtime.context.dataApplicationHost),
      issues: host!.runtime.composition.healthIssues(['keeco-data-chat'])
    });
    const allowed = new Set(
      applications.flatMap((app) => app.capabilityIds.map((id) => `app.${id}`))
    );
    const approved = new Set<string>();
    const draft = await api<{ submissionToken: string }>('/api/v1/session-drafts', {}, 201);
    const accepted = await api<{ sessionId: string }>(
      '/api/v1/session-inputs',
      {
        submissionToken: draft.submissionToken,
        ...(sessionId ? { sessionId } : {}),
        kind: 'advance',
        modelId: model.data.id,
        text,
        applications,
        executionOptions: { taskMode: 'execute', approvalMode: 'on_demand' }
      },
      202
    );
    sessionId = accepted.sessionId;
    report.sessionId = sessionId;
    // Native skill delivery involves many model turns (schemas, source files,
    // coverage, validation and installation), each through the real provider.
    const until = Date.now() + 30 * 60 * 1000;
    let status = 'pending';
    let runId: string | null = null;
    while (Date.now() < until) {
      const detail = await api<{ session: { mainRunId: string | null } }>(
        `/api/v1/sessions/${sessionId}`
      );
      runId = detail.session.mainRunId;
      const record = runId ? await host!.runs!.store.getRun(runId) : null;
      status = record?.status ?? 'pending';
      if (runId && runId !== lastRunId) {
        const pending = await api<{
          approvals: {
            actionable: boolean;
            callId: string;
            capabilityId: string;
            requestDigest: string;
          }[];
        }>(`/api/v1/runs/${runId}/approvals`);
        for (const row of pending.approvals.filter(
          (row) => row.actionable && !approved.has(row.callId)
        )) {
          assert(
            allowed.has(row.capabilityId),
            `Approval outside explicitly selected test App: ${row.capabilityId}`
          );
          await api(`/api/v1/runs/${runId}/approvals/${encodeURIComponent(row.callId)}`, {
            decision: 'approved',
            requestDigest: row.requestDigest
          });
          approved.add(row.callId);
          console.log('APPWEAVE_ACCEPTANCE approved exact App call', row.capabilityId);
        }
        if (['succeeded', 'failed', 'cancelled', 'exhausted'].includes(status)) break;
      }
      await delay(1000);
    }
    const items = await api(`/api/v1/sessions/${sessionId}/items?limit=100`);
    await writeFile(
      join(evidence, `session-${Date.now()}.json`),
      JSON.stringify({ status, runId, items }, null, 2),
      { mode: 0o600 }
    );
    console.log('APPWEAVE_ACCEPTANCE turn', status, runId);
    assert.equal(status, 'succeeded');
    assert.notEqual(runId, lastRunId);
    lastRunId = runId;
    return JSON.stringify(items);
  };
  await run(
    '请只调用一次已选灵玑织语应用的 appweave.tasks.list，报告真实任务状态，不用其他工具。',
    [weave]
  );
  const resource = await api<Resource>(
    '/api/v1/interactions/resources',
    { kind: 'browser', url: origin, sessionId },
    201
  );
  const browser = host.runtime.context.browserUse.plugin;
  const admission = await browser.service.applicationResourceAdmission({
    subjectId: current.ownerId,
    resourceId: resource.resourceId,
    readOnly: true
  });
  await browser.provider.borrowApplicationPage(
    admission.binding,
    admission.assertCurrent,
    async (leased) => {
      const page = leased as Page;
      await page.context().addCookies([{ name: 'weave_fixture', value: 'owned', url: origin }]);
      await page.goto(origin);
    }
  );
  report.resourceId = resource.resourceId;
  await run(
    `请调用 appweave.capture，resourceId=${resource.resourceId}，mode=record，durationMs=1500。网站每隔400毫秒会查询条目，保持同一个标签。随后用真实 capture 任务 ID 调用 context.prepare，并读取任务书、schema和页面材料，完成逐页业务模型抽取，task.write 后 task.collect。必须至少包含真实证据支持的“条目”实体和“查询条目”操作，不能伪造证据，不用终端。`,
    [weave]
  );
  const taskRoot = join(root, 'data/application-engine-evidence', weave.installationId);
  const taskDb = new DatabaseSync(join(taskRoot, 'appweave.sqlite'), { readOnly: true });
  const completed = (kind: string) =>
    taskDb
      .prepare('SELECT id, detail FROM tasks WHERE kind=? AND state=? ORDER BY created_at DESC')
      .get(kind, 'done');
  try {
    const context = completed('context');
    assert(context, 'real model must complete native context collection');
    report.contextId = context.id;
    const contextModel = JSON.parse(
      await readFile(join(taskRoot, 'tasks', String(context.id), 'context_model.json'), 'utf8')
    );
    assert(contextModel.entities.length && contextModel.operations.length, 'nonempty native model');
    await run(
      `请用已完成业务模型 contextId=${String(context.id)} 调用 skills.prepare，然后按实际任务书、模板和来源开发一个可执行的只读技能 fixture-items，版本0.1.0。网站baseUrl=${origin}，使用现有登录会话 fetch GET /api/items。必须提交完整的SKILL.md、skill.json、src/index.ts、scripts/run.ts及引用的runtime文件，覆盖真实查询操作；src/index.ts 导出 operations，返回含runId/operationId/status/complete/data的原生OperationResult。输入schema为内联object，代码用原生fetch和ctx.site，不能依赖外部模块或本机凭据。读取并遵守任务schema，完成coverage和原生收卷，通过后调用 skills.install。必须真实使用织语工具完成，不使用终端。`,
      [weave]
    );
    assert(completed('skills'), 'real model must complete native skill collection');
    const generated = await selection('appweave.fixture-items');
    report.generated = generated;
    // Change data after generation so replaying captured data cannot pass.
    itemName = `织语验收条目-${randomBytes(8).toString('hex')}`;
    const before = requests.length;
    await run(
      `请发现并执行已选生成应用的查询条目工具，resourceId=${resource.resourceId}，input={}。返回真实条目ID和名称。只使用生成应用，不使用其他浏览器或终端工具。`,
      [generated]
    );
    // Assert the generated runtime's durable result, not an earlier model
    // message or captured response that also appears in the Session timeline.
    const receiptsRoot = join(
      root,
      'data/application-engine-evidence',
      generated.installationId,
      'runs'
    );
    const receipts = await Promise.all(
      (await readdir(receiptsRoot)).map(async (file) =>
        JSON.parse(await readFile(join(receiptsRoot, file), 'utf8'))
      )
    );
    const completedReceipts = receipts.filter((receipt) => receipt.status === 'completed');
    assert(completedReceipts.length, 'generated operation must actually execute');
    const result = JSON.stringify(completedReceipts);
    assert(result.includes('fixture-item-001') && result.includes(itemName));
    await writeFile(
      join(evidence, 'runtime-receipts.json'),
      JSON.stringify(completedReceipts, null, 2),
      { mode: 0o600 }
    );
    assert(requests.length > before);
    assert(requests.slice(before).every((cookie) => cookie.includes('weave_fixture=owned')));
    await browser.provider.borrowApplicationPage(
      admission.binding,
      admission.assertCurrent,
      async (leased) => {
        assert.equal((leased as Page).context().pages().length, 1);
        await (leased as Page).screenshot({ path: join(evidence, 'appweave-existing-tab.png') });
      }
    );
    assert(provider.calls.some((call) => (call.billingReceipts ?? 0) > 0));
    report.reusedExistingTab = true;
    report.passed = true;
  } finally {
    taskDb.close();
  }
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  process.exitCode = 1;
  console.error('APPWEAVE_ACCEPTANCE FAILED', report.error);
} finally {
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
  await host?.close();
  await provider?.close();
  await new Promise<void>((resolve) => website.close(() => resolve()));
  if (report.passed) {
    await rm(root, { recursive: true, force: true });
    report.cleaned = true;
    await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), {
      mode: 0o600
    });
  }
}
