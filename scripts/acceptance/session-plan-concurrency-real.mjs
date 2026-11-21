// Node 24, built checkout, normal desktop vault host running. Synthetic data only.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configSchema } from '@keeco/config';
import { SessionResources } from '@keeco/session';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
import { RunExecutionSlot } from '../../packages/execution-plane/dist/harness/run-execution-slot.js';
import { openOwnerDefaultInference } from './owner-default-inference.mjs';
import {
  profileSessionExecution,
  measureSample,
  measureChild,
  summarizeSamples
} from './session-execution-profiler.mjs';
import { observeLocalInference } from './harness-efficiency-meter.mjs';

const [output, mode = 'parked', countText = '20'] = process.argv.slice(2);
const count = Number(countText),
  concurrency = 4;
assert(output && ['direct', 'parked', 'held'].includes(mode));
assert(Number.isInteger(count) && count >= 1 && count <= 24);
const upstream = await openOwnerDefaultInference();
const meter = await observeLocalInference(upstream, {
  sampleTag: (body) => JSON.stringify(body.messages).match(/验收序号 (\d+)/)?.[1]
});
const root = await mkdtemp(join(tmpdir(), 'keeco-plan-concurrency-'));
const port = await allocateLoopbackPort(),
  origin = 'http://127.0.0.1:' + port;
const key = randomBytes(32),
  released = Promise.withResolvers(),
  entered = Promise.withResolvers();
const originalWait = RunExecutionSlot.prototype.wait;
const originalRead = SessionResources.prototype.read;
// Benchmark-only control reproduces the previous permit lifetime without changing tools/model.
if (mode === 'held')
  RunExecutionSlot.prototype.wait = async function (work) {
    return work();
  };
let host, cookie, graph, graphTimer, profile;
const report = {
  mode,
  model: upstream.modelId,
  protocol: upstream.protocol,
  concurrency,
  count,
  gate: 'synthetic graph resource held until chat samples finish (maximum 100 seconds)',
  startedAt: new Date().toISOString(),
  samples: [],
  passed: false
};
await mkdir(dirname(resolve(output)), { recursive: true });
const persist = () => writeFile(output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
async function api(url, payload) {
  const res = await host.app.inject({
    url,
    method: payload === undefined ? 'GET' : 'POST',
    headers: { host: '127.0.0.1:' + port, origin, cookie },
    ...(payload === undefined ? {} : { payload })
  });
  assert(res.statusCode < 300, url + ' ' + res.statusCode + ' ' + res.body.slice(0, 300));
  return res.json();
}
async function turn(text, attachmentId, graphTask = false) {
  const { sessionId } = await api('/api/v1/sessions', {
    commandKey: randomBytes(16).toString('hex'),
    title: '并发验收'
  });
  const sample = { sessionId, firstTextMs: null, sampleTag: text.match(/验收序号 (\d+)/)?.[1] };
  if (!graphTask) report.samples.push(sample);
  const start = performance.now();
  sample.startedAt = start;
  const unsubscribe = host.bridge.previewHub.subscribe(sessionId, (frame) => {
    if ((frame.contentKind ?? 'text') === 'text' && frame.delta && sample.firstTextMs === null) {
      sample.visibleAt = performance.now();
      sample.firstTextMs = Math.round(sample.visibleAt - start);
    }
  });
  try {
    const draft = await api('/api/v1/session-drafts', {});
    await api('/api/v1/session-inputs', {
      submissionToken: draft.submissionToken,
      sessionId,
      kind: 'advance',
      text,
      ...(attachmentId ? { attachmentVersionIds: [attachmentId] } : {}),
      executionOptions: { approvalMode: 'full_access', taskMode: graphTask ? 'execute' : 'ask' }
    });
    sample.submissionReturnedAt = performance.now();
    const deadline = performance.now() + 180000;
    while (performance.now() < deadline) {
      const { items } = await api('/api/v1/sessions/' + sessionId + '/items?conversation=1');
      if (
        sample.firstTextMs === null &&
        items.some((item) => item.kind === 'agent_message' && item.payload.text?.trim())
      ) {
        sample.visibleAt = performance.now();
        sample.firstTextMs = Math.round(sample.visibleAt - start);
        sample.firstTextSource = 'committed-message (40ms polling)';
      }
      const rows = (
        await host.runtime.context.sqliteDatabase.query(
          "SELECT id,status,output,failure FROM agent_runs WHERE session_id=? AND run_role='root'",
          [sessionId]
        )
      ).rows;
      const run = rows[0];
      if (run?.status === 'succeeded' && sample.firstTextMs === null) {
        // Terminal Run and its public projection are separate commits. Observe
        // the public item too; do not substitute a DB completion timestamp.
        await delay(40);
        continue;
      }
      if (run && ['succeeded', 'failed', 'canceled'].includes(run.status)) {
        Object.assign(sample, {
          runId: run.id,
          status: run.status,
          output: run.output,
          failure: run.failure,
          elapsedMs: Math.round(performance.now() - start)
        });
        const calls = (
          await host.runtime.context.sqliteDatabase.query(
            "SELECT kind,call_id,provider_or_tool,intent,receipt FROM agent_call_correlations WHERE run_id=? AND provider_or_tool<>'bridge-settlement'",
            [run.id]
          )
        ).rows;
        sample.modelCalls = calls.filter((call) => call.kind === 'model').length;
        sample.toolCalls = calls.filter((call) => call.kind === 'tool').length;
        if (graphTask) {
          const plans = calls.filter((call) => call.provider_or_tool === 'agent.executePlan');
          const submitted = plans.filter(
            (call) => JSON.parse(call.receipt ?? 'null')?.result?.value?.childRunId
          );
          sample.planAttempts = plans.map((call) => ({
            callId: call.call_id,
            outcome: JSON.parse(call.receipt ?? 'null')?.outcome,
            childRunId: JSON.parse(call.receipt ?? 'null')?.result?.value?.childRunId
          }));
          const plan = submitted.length === 1 ? submitted[0] : undefined;
          const receipt = plan && JSON.parse(plan.receipt ?? 'null');
          const value = receipt?.result?.value;
          const child = value?.childRunId && (await host.runs.store.getRun(value.childRunId));
          sample.child = {
            callId: plan?.call_id,
            delegationId: value?.delegationId,
            runId: child?.id,
            status: child?.status,
            resultStatus: value?.status,
            nodes: value?.nodes
          };
          sample.graphPassed =
            receipt?.outcome === 'succeeded' &&
            value?.status === 'succeeded' &&
            child?.status === 'succeeded' &&
            value?.nodes?.length === 2 &&
            value.nodes.every((node) => node.status === 'succeeded');
        }
        if (!graphTask) {
          measureSample(sample, profile.events, meter.calls);
          sample.passed =
            run.status === 'succeeded' &&
            sample.firstTextMs !== null &&
            sample.modelCalls === 1 &&
            sample.timingComplete &&
            sample.toolCalls === 0 &&
            /96/.test(run.output) &&
            /98[.．]4/.test(run.output) &&
            /2[.．]4/.test(run.output);
          await persist();
        }
        return sample;
      }
      await delay(40);
    }
    throw new Error('turn timeout');
  } finally {
    unsubscribe();
  }
}
try {
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName: 'concurrency_' + port },
      runtime: { maxConcurrentAttempts: concurrency },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      userTerminalHome: root,
      hostKey: {
        id: 'concurrency',
        state: async () => 'available',
        current: async () => ({ keyId: 'test', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  profile = profileSessionExecution(host);
  const bootstrap = await host.owners.bootstrap({
    ip: '127.0.0.1',
    userAgent: 'concurrency-acceptance'
  });
  cookie = 'concurrency_' + port + '=' + bootstrap.token;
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
  const provider = (
    await api('/api/v1/model-providers?scope=own', {
      providerKey: 'concurrency',
      name: 'concurrency',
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
  if (mode !== 'direct') {
    const grant = (await api('/api/v1/account/capability-authorizations')).capabilities.find(
      (c) => c.id === 'session.resource.read'
    );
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
    const text = '批号 MICA-742，共 37 件。';
    const form = new globalThis.FormData();
    form.append('file', new globalThis.Blob([text], { type: 'text/plain' }), 'synthetic.txt');
    const request = new globalThis.Request(origin, { method: 'POST', body: form });
    const res = await host.app.inject({
      method: 'POST',
      url: '/api/v1/agent-attachments',
      headers: {
        host: '127.0.0.1:' + port,
        origin,
        cookie,
        'content-type': request.headers.get('content-type')
      },
      payload: Buffer.from(await request.arrayBuffer())
    });
    assert.equal(res.statusCode, 201);
    const attachment = res.json();
    SessionResources.prototype.read = async function (...args) {
      entered.resolve();
      await released.promise;
      return originalRead.apply(this, args);
    };
    graph = turn(
      '用 tools.load 加载 agent.executePlan，然后提交一张含两个并行分支的图，分别用 session.resource.read 读取同一附件。每个分支一个节点 A 或 B，join.mode 为 all，join.export 为 {"text":"content.A.text","digest":"version.B.digest"}，分支分别名为 content 和 version。return 为 ["text","digest"]。收到图结果后，只返回批号与件数。resourceId 为 artifact:' +
        (attachment.artifactId ?? attachment.id) +
        '，versionRef 为 sha256:' +
        createHash('sha256').update(text).digest('hex'),
      attachment.id,
      true
    );
    // Observe a real graph reaching its resource owner; never fabricate model output.
    await Promise.race([
      entered.promise,
      graph.then((result) => {
        throw new Error('graph finished before gate: ' + JSON.stringify(result));
      }),
      delay(60000).then(() => {
        throw new Error('graph gate timeout');
      })
    ]);
    graphTimer = setTimeout(() => {
      report.gateTimedOut = true;
      released.resolve();
    }, 100000);
  }
  const start = performance.now();
  for (let n = 0; n < count; n += concurrency) {
    await Promise.all(
      Array.from({ length: Math.min(concurrency, count - n) }, (_, i) =>
        turn(
          '这是心算题，不需要计划或工具，直接作答。原价 135 元。先打八折再减 12 元，和先减 12 元再打八折，各多少钱，相差多少？只返回三个数。验收序号 ' +
            (n + i + 1)
        )
      )
    );
  }
  report.totalMs = Math.round(performance.now() - start);
  released.resolve();
  clearTimeout(graphTimer);
  if (graph) report.graph = await graph;
  const values = report.samples
    .map((s) => s.firstTextMs)
    .filter((v) => v !== null)
    .sort((a, b) => a - b);
  const quantile = (p) => values[Math.ceil(p * values.length) - 1] ?? null;
  report.ttft = {
    p50: quantile(0.5),
    p95: quantile(0.95),
    max: values.at(-1) ?? null,
    observed: values.length,
    definition:
      'session submission to first visible answer via preview or committed message (40ms polling); includes queueing; excludes reasoning'
  };
  report.passed =
    report.samples.length === count &&
    report.samples.every((s) => s.passed) &&
    !report.gateTimedOut &&
    (!report.graph || (report.graph.status === 'succeeded' && report.graph.graphPassed));
  report.inference = meter.calls;
  report.phases = summarizeSamples(report.samples);
  report.profile = { events: profile.events, reads: profile.reads, dropped: profile.dropped };
  if (report.graph) report.graph.phases = measureChild(report.graph, profile.events);
  report.passed &&=
    profile.dropped === 0 &&
    (!report.graph ||
      Object.values(report.graph.phases).every((value) => Number.isFinite(value) && value >= 0));
  await persist();
  console.log(
    JSON.stringify({ mode, passed: report.passed, ttft: report.ttft, totalMs: report.totalMs })
  );
  if (!report.passed) process.exitCode = 1;
} catch (error) {
  report.error = error.message;
  report.inference = meter.calls;
  if (profile)
    report.profile = { events: profile.events, reads: profile.reads, dropped: profile.dropped };
  await persist();
  throw error;
} finally {
  released.resolve();
  clearTimeout(graphTimer);
  if (graph) await graph.catch(() => {});
  profile?.close();
  SessionResources.prototype.read = originalRead;
  RunExecutionSlot.prototype.wait = originalWait;
  try {
    await host?.close();
  } finally {
    await meter.close();
    await upstream.close();
    await rm(root, { recursive: true, force: true });
  }
}
