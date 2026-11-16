// Run with Node 24 after building the checkout. The private config describes an
// already-running OpenAI-compatible inference endpoint for this experiment.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { scoreHarnessTask } from './harness-efficiency-score.mjs';
import { observeLocalInference } from './harness-efficiency-meter.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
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
    id: 'attachment',
    prompts: ['请从附件中提取批号与件数，用中文逗号隔开，只返回这两个值。']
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
      '请用 agent.capabilities 搜索 listthemes，再实际查询 Office 的 PPTX 主题目录，从查询返回的内置主题中给我两个不同的主题 ID。只列 ID。'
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
assert(
  output && process.env.HARNESS_REAL_LOCAL_CONFIG,
  'Pass output path and HARNESS_REAL_LOCAL_CONFIG'
);
const selected = process.argv[3];
assert(
  tasks.some((task) => task.id === selected),
  'Pass one task ID: direct, planned, office, readback, history, attachment. Restart inference between cases for a cold cache.'
);
const file = await open(process.env.HARNESS_REAL_LOCAL_CONFIG, 'r');
let upstream;
try {
  assert(((await file.stat()).mode & 0o077) === 0, 'Model config must be private');
  upstream = JSON.parse(await file.readFile('utf8'));
} finally {
  await file.close();
}
assert.equal(new URL(upstream.baseUrl).hostname, '127.0.0.1');
assert(upstream.apiKey && upstream.modelId && upstream.maxOutputTokens);
if (upstream.contextLength != null)
  assert(Number.isSafeInteger(upstream.contextLength) && upstream.contextLength > 0);
const root = await mkdtemp(join(tmpdir(), 'keeco-harness-efficiency-'));
const port = await allocateLoopbackPort();
const origin = 'http://127.0.0.1:' + port;
const key = randomBytes(32);
const report = {
  model: upstream.modelId,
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
  await api(
    '/api/v1/auth/local-host',
    {},
    { 'x-keeco-local-bootstrap': '1', 'x-keeco-local-proof': host.issueLocalBootstrapProof() }
  );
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
      protocol: 'openai.chat'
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
    const unsubscribe = host.bridge.previewHub.subscribe(sessionId, (frame) => {
      if (
        (frame.contentKind === 'text' || frame.contentKind === 'reasoning_summary') &&
        frame.delta
      ) {
        previewItems.set(frame.itemId, frame.runId);
      }
    });
    const startedAt = Date.now();
    const start = performance.now();
    for (const prompt of task.prompts) {
      let attachmentId;
      if (task.id === 'attachment') {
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
        attachmentId = res.json().id;
      }
      const draft = await api('/api/v1/session-drafts', {});
      const input = await api('/api/v1/session-inputs', {
        submissionToken: draft.submissionToken,
        ...(sessionId ? { sessionId } : {}),
        kind: 'advance',
        modelId: model.id,
        text: prompt,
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
        const settled = items.find(
          (x) => x.payload.lastEventType === 'run.settled' && !previousRuns.has(x.payload.runId)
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
          ...(c.name === 'agent.capabilities' ? { searchArguments: intent.arguments } : {}),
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
  await rm(root, { recursive: true, force: true });
  await persist();
}
