// Run with Node 24 after building the checkout and starting its normal desktop host.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { scoreHarnessTask } from './harness-efficiency-score.mjs';
import { openOwnerDefaultInference } from './owner-default-inference.mjs';
import { observeLocalInference } from './harness-efficiency-meter.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';

const filler = Array.from({ length: 680 }, (_, n) => `Archived row ${n} ${'-'.repeat(88)}`).join(
  '\n'
);
const tasks = [
  {
    id: 'graph',
    prompts: [
      '用 tools.load 加载 agent.executePlan，通过一张图核对附件。建立两个并行分支：content 的 A 读取附件、C 使用 A 返回的 resourceId 和 versionRef 再读取；version 的 B 读取同一附件的 digest。所有节点使用 session.resource.read。join 导出 content.C.text 和 version.B.digest，收到工具的终态结果后再回答。最终只返回两个值，用中文逗号隔开。件数只写数字，省略标签、单位和句号。'
    ]
  },
  {
    id: 'attachment',
    prompts: ['请从附件中提取批号与件数，用中文逗号隔开。件数只写数字，不加单位。只返回这两个值。']
  },
  {
    id: 'direct',
    prompts: [
      '这是心算题，不需要计划或工具，直接作答。原价 135 元。先打八折再减 12 元，和先减 12 元再打八折，各多少钱，相差多少？只返回三个数。'
    ]
  },
  {
    id: 'planned',
    prompts: [
      '用 agent.plan 记录核对 A、B 两步，然后用 agent.finish 结算。输入已核对，A 的值是 66，B 的值是 63，仅需原样转录；不查询数据库，不需其他工具。最终仅交付一行“A=数字，B=数字”。'
    ]
  },
  {
    id: 'office',
    prompts: [
      '请用 tools.load 搜索 listthemes，再实际查询 Office 的 PPTX 主题目录，从查询返回的内置主题中给我两个不同的主题 ID。只列 ID。'
    ]
  },
  {
    id: 'readback',
    prompts: [
      '搜索 listthemes，实际查询 Office 的 PPTX 主题目录。用 agent.result 读回本次目录调用的原始回执，然后从原始回执给出一个主题 ID。'
    ]
  },
  {
    id: 'history',
    prompts: [
      '这三条是普通对话，无需调用工具。第一批的批号是 QUARTZ-716，状态是待复核。下面是已经归档的抽检流水。收到请只答“收到”。\n' +
        filler.slice(0, Math.floor(filler.length / 2)),
      '追加记录，负责人代号改为 LIME-39。只答“收到”。\n' +
        filler.slice(Math.floor(filler.length / 2)),
      '这次请返回第一批的批号、当前负责人代号和第一批状态。'
    ]
  }
];
const output = process.argv[2];
const selected = process.argv[3];
assert(output && tasks.some((task) => task.id === selected), 'Pass a report path and task ID.');
const plansEnabled = !process.argv.includes('--without-session-plans');
const upstream = await openOwnerDefaultInference();
const root = await mkdtemp(join(tmpdir(), 'keeco-harness-efficiency-'));
const port = await allocateLoopbackPort();
const origin = 'http://127.0.0.1:' + port;
const key = randomBytes(32);
const report = {
  model: upstream.modelId,
  plansEnabled,
  protocol: upstream.protocol,
  contextLength: upstream.contextLength ?? null,
  maxOutputTokens: upstream.maxOutputTokens,
  taskDigest: createHash('sha256')
    .update(JSON.stringify(tasks.map(({ id, prompts }) => [id, prompts])))
    .digest('hex'),
  startedAt: new Date().toISOString(),
  results: []
};
await mkdir(dirname(resolve(output)), { recursive: true });
const persist = () => writeFile(output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
const meter = await observeLocalInference(upstream);
let host, cookie;
async function api(path, data, headers = {}) {
  const res = await host.app.inject({
    method: data === undefined ? 'GET' : 'POST',
    url: path,
    headers: { host: '127.0.0.1:' + port, origin, ...(cookie ? { cookie } : {}), ...headers },
    ...(data === undefined ? {} : { payload: data })
  });
  assert(res.statusCode < 300, path + ' ' + res.statusCode + ' ' + res.body.slice(0, 300));
  if (res.headers['set-cookie']) cookie = [].concat(res.headers['set-cookie'])[0].split(';')[0];
  return res.json();
}
try {
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'efficiency_' + port
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      sessionPlans: plansEnabled,
      userTerminalHome: root,
      hostKey: {
        id: 'efficiency',
        state: async () => 'available',
        current: async () => ({ keyId: 'efficiency', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const bootstrap = await host.owners.bootstrap({
    ip: '127.0.0.1',
    userAgent: 'efficiency-acceptance'
  });
  cookie = 'efficiency_' + port + '=' + bootstrap.token;
  const directory = '/api/v1/standard-plugins/installations';
  for (const item of await api(directory)) {
    if (
      ['@keeco/plugins/sessions', '@keeco/plugins/files'].includes(item.revision.packageKey) &&
      item.installation.desiredState !== 'enabled'
    )
      await api(directory + '/' + item.installation.id + '/enable', {
        expectedControlVersion: item.installation.controlVersion
      });
  }
  if (selected === 'graph') {
    const catalog = await api('/api/v1/account/capability-authorizations');
    const grant = catalog.capabilities.find((c) => c.id === 'session.resource.read');
    await api('/api/v1/account/capability-settings/batch', {
      enabled: true,
      items: [
        {
          capability: grant.id,
          revision: grant.settingsRevision,
          definitionDigest: grant.definitionDigest
        }
      ]
    });
  }
  const provider = (
    await api('/api/v1/model-providers?scope=own', {
      providerKey: 'benchmark',
      name: 'Benchmark',
      baseUrl: meter.baseUrl,
      apiKey: meter.apiKey
    })
  ).data;
  const model = (
    await api('/api/v1/models?scope=own', {
      providerId: provider.id,
      modelId: upstream.modelId,
      upstreamModelId: upstream.modelId,
      name: upstream.modelId,
      protocol: upstream.protocol
    })
  ).data;
  await api('/api/v1/models/update?scope=own&id=' + model.id, {
    ...(upstream.contextLength != null ? { contextLength: upstream.contextLength } : {}),
    maxOutputTokens: upstream.maxOutputTokens
  });
  await api('/api/self/v1/models/default', { defaultModelId: model.id });
  const db = host.runtime.context.sqliteDatabase;
  const query = async (sql, params = []) => (await db.query(sql, params)).rows;
  for (const task of tasks.filter((task) => task.id === selected)) {
    const result = { id: task.id, turns: [], passed: false };
    report.results.push(result);
    const [{ seq }] = await query('SELECT COALESCE(MAX(seq),0) AS seq FROM usage_events');
    const wireStart = meter.calls.length;
    const previousRuns = new Set();
    const { sessionId } = await api('/api/v1/sessions', {
      commandKey: 'efficiency-' + task.id,
      title: task.id
    });
    const previewItems = new Map();
    let firstTextAt;
    let firstVisibleAnswerAt;
    const unsubscribe = host.bridge.previewHub.subscribe(sessionId, (frame) => {
      if (
        (frame.contentKind === 'text' || frame.contentKind === 'reasoning_summary') &&
        frame.delta
      ) {
        if (frame.contentKind === 'text') firstTextAt ??= performance.now();
        previewItems.set(frame.itemId, frame.runId);
      }
    });
    const startedAt = Date.now();
    const start = performance.now();
    for (const prompt of task.prompts) {
      let attachmentId;
      let reference = '';
      if (task.id === 'attachment' || task.id === 'graph') {
        const form = new globalThis.FormData();
        form.append(
          'file',
          new globalThis.Blob(['批号 MICA-742，共 37 件。'], { type: 'text/plain' }),
          '入库记录.txt'
        );
        const upload = new globalThis.Request(origin, { method: 'POST', body: form });
        const res = await host.app.inject({
          method: 'POST',
          url: '/api/v1/agent-attachments',
          headers: {
            host: '127.0.0.1:' + port,
            origin,
            cookie,
            'content-type': upload.headers.get('content-type')
          },
          payload: Buffer.from(await upload.arrayBuffer())
        });
        assert.equal(res.statusCode, 201, res.body);
        const uploaded = res.json();
        attachmentId = uploaded.id;
        if (task.id === 'graph')
          reference =
            '\n附件 resourceId 为 artifact:' +
            (uploaded.artifactId ?? attachmentId) +
            '，versionRef 为 sha256:' +
            createHash('sha256').update('批号 MICA-742，共 37 件。').digest('hex');
      }
      const draft = await api('/api/v1/session-drafts', {});
      const input = await api('/api/v1/session-inputs', {
        submissionToken: draft.submissionToken,
        ...(sessionId ? { sessionId } : {}),
        kind: 'advance',
        modelId: model.id,
        text: prompt + reference,
        ...(attachmentId ? { attachmentVersionIds: [attachmentId] } : {}),
        executionOptions: {
          approvalMode: 'full_access',
          taskMode: ['direct', 'history'].includes(task.id) ? 'ask' : 'execute'
        }
      });
      assert.equal(input.sessionId, sessionId);
      const expires = performance.now() + 180000;
      let turn;
      do {
        const { items } = await api('/api/v1/sessions/' + sessionId + '/items?conversation=1');
        if (
          items.some(
            (x) =>
              x.kind === 'agent_message' &&
              x.payload.text?.trim() &&
              !previousRuns.has(x.payload.runId)
          )
        )
          firstVisibleAnswerAt ??= performance.now();
        const children = new Set(
          task.id === 'graph'
            ? (
                await query("SELECT id FROM agent_runs WHERE session_id=? AND run_role='child'", [
                  sessionId
                ])
              ).map((row) => row.id)
            : []
        );
        const settled = items.find(
          (x) =>
            x.payload.lastEventType === 'run.settled' &&
            !previousRuns.has(x.payload.runId) &&
            !children.has(x.payload.runId)
        );
        if (settled) {
          const p = settled.payload;
          const final = items.find((x) => x.itemId === p.resultItemId);
          if (p.status === 'succeeded' && p.resultItemId && !final) {
            await delay(100);
            continue;
          }
          previousRuns.add(p.runId);
          turn = {
            runId: p.runId,
            status: p.status,
            final: final?.payload.text ?? '',
            resultItemId: p.resultItemId,
            intermediatePreviews: [...previewItems].filter(
              ([itemId, runId]) => runId === p.runId && itemId !== p.resultItemId
            ).length,
            intermediateReplies: items.filter(
              (x) =>
                x.kind === 'agent_message' &&
                x.itemId !== p.resultItemId &&
                x.payload.runId === p.runId &&
                x.payload.text?.trim()
            ).length,
            publicAnswerCopies: final?.payload.text
              ? items.filter(
                  (x) => x.payload.runId === p.runId && x.payload.text === final.payload.text
                ).length
              : 0,
            visibleSummaryChars: items
              .filter((x) => x.payload.runId === p.runId)
              .reduce((sum, x) => sum + (x.payload.reasoningSummary?.length ?? 0), 0),
            ...(p.failure ? { failure: p.failure } : {})
          };
          break;
        }
        await delay(100);
      } while (performance.now() < expires);
      result.turns.push(turn ?? { status: 'timeout' });
      if (!turn || turn.status !== 'succeeded') break;
    }
    unsubscribe();
    const firstAnswer = Math.min(firstTextAt ?? Infinity, firstVisibleAnswerAt ?? Infinity);
    result.firstVisibleAnswerMs = Number.isFinite(firstAnswer)
      ? Math.round(firstAnswer - start)
      : null;
    result.elapsedMs = Math.round(performance.now() - start);
    const rows = await query('SELECT record FROM usage_events WHERE seq>? ORDER BY seq', [seq]);
    result.usage = rows.map(({ record }) => {
      const u = JSON.parse(record);
      return {
        requestId: u.requestId,
        status: u.status,
        usage: u.usage,
        costDecimal: u.costDecimal,
        currency: u.currency
      };
    });
    result.providerCalls = meter.calls.slice(wireStart);
    result.tools = [];
    for (const runId of previousRuns) {
      const calls = await query(
        "SELECT call_id,provider_or_tool AS name,intent,receipt,receipt_recorded_at FROM agent_call_correlations WHERE run_id=? AND kind='tool' ORDER BY intent_recorded_at",
        [runId]
      );
      for (const c of calls) {
        const rec = JSON.parse(c.receipt ?? 'null');
        const intent = JSON.parse(c.intent ?? '{}');
        const value = rec?.result?.value;
        result.tools.push({
          name: c.name,
          ...(c.name === 'tools.load' ? { searchArguments: intent.arguments } : {}),
          resultElapsedMs: c.receipt_recorded_at
            ? Date.parse(c.receipt_recorded_at) - startedAt
            : null,
          callId: c.call_id,
          ...(c.name === 'agent.result'
            ? {
                sourceTool: value?.tool,
                sourceCallId: value?.callId,
                part: value?.part,
                offset: value?.offset,
                idsInReadPage:
                  typeof value?.content === 'string'
                    ? [
                        ...new Set(
                          value.content.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi) ?? []
                        )
                      ]
                    : []
              }
            : {}),
          ...(c.name === 'agent.executePlan'
            ? {
                graphStatus: value?.status,
                childRunId: value?.childRunId,
                graphNodes: value?.nodes?.map(({ node, status, operation }) => ({
                  node,
                  status,
                  operation
                })),
                observedText:
                  value?.result && Object.values(value.result).includes('批号 MICA-742，共 37 件。')
              }
            : {}),
          ...(c.name === 'agent.plan'
            ? { plannedSteps: value?.steps?.map((step) => step.text) }
            : {}),
          ...(c.name === 'agent.finish' ? { finishStatus: value?.status } : {}),
          ...(Array.isArray(value?.loadedTools) ? { loadedTools: value.loadedTools } : {}),
          modelResultCharacters: Math.max(
            0,
            ...result.providerCalls.flatMap((call) =>
              call.toolMessages
                .filter((message) => 'tool:' + message.callId === c.call_id)
                .map((message) => message.characters)
            )
          ),
          receiptCharacters: typeof value === 'undefined' ? 0 : JSON.stringify(value).length,
          operation: intent.executionPin?.operation ?? intent.arguments?.operation,
          ok: rec?.outcome === 'succeeded' && rec?.result?.isError !== true,
          ...((intent.executionPin?.operation ?? intent.arguments?.operation) === 'listthemes' ||
          c.name.endsWith('listthemes')
            ? {
                themeIds: (value?.templates ?? [])
                  .filter(
                    (t) => t.kind === 'theme' && t.origin === 'builtin' && t.format === 'pptx'
                  )
                  .map((t) => t.templateId)
              }
            : {})
        });
      }
    }
    const work = result.tools.findIndex(
      (tool) =>
        tool.ok &&
        (tool.name === 'office.listthemes' ||
          (tool.name === 'session.office' && tool.operation === 'listthemes'))
    );
    if (work >= 0)
      result.firstCatalogResult = {
        precedingCalls: work,
        elapsedMs: result.tools[work].resultElapsedMs
      };
    result.passed = scoreHarnessTask(result);
    await persist();
    console.log(
      JSON.stringify({
        id: task.id,
        pass: result.passed,
        elapsedMs: result.elapsedMs,
        requests: result.usage.length
      })
    );
    if (!result.passed) process.exitCode = 1;
    if (result.turns.at(-1)?.status === 'timeout')
      throw Error('Timed-out run still active; do not attribute later calls to the next task');
  }
} finally {
  await host?.close();
  await meter.close();
  await upstream.close();
  await rm(root, { recursive: true, force: true });
  await persist();
}
