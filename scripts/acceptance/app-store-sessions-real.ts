/** Isolated application-policy acceptance through the real authorized model gateway. */
import { acceptancePath } from './acceptance-location.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { openConnectedCodingModel } from './connected-coding-model.js';

const evidence = resolve(process.argv[2] ?? '.local/app-store-c-real');
const root = await mkdtemp(join(tmpdir(), 'keeco-app-store-real-'));
await mkdir(evidence, { recursive: true });
const report: Record<string, unknown> = {
  isolated: true,
  realModel: false,
  passed: false,
  cleaned: false
};
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
let provider: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
try {
  provider = await openConnectedCodingModel(
    resolve(process.env.ACCEPTANCE_CONNECTED_DATA_ROOT ?? acceptancePath()),
    process.env.ACCEPTANCE_MODEL_ID,
    { maxOutputTokens: 1024 }
  );
  report.model = provider.model.name;
  report.calls = provider.calls;
  const key = randomBytes(32);
  const origin = 'http://127.0.0.1';
  host = await startPersonalLocal(
    configSchema.parse({
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      identity: { mode: 'local-default', localOrigin: origin, cookieName: 'isolated_c_real' },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      hostKey: {
        id: 'isolated-c-real',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-c-real', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated-acceptance' });
  const headers = { host: '127.0.0.1', origin, cookie: `isolated_c_real=${boot.token}` };
  const api = async <T>(url: string, payload?: object, expected = 200): Promise<T> => {
    const response = await host!.app.inject({
      url,
      headers,
      ...(payload ? { method: 'POST', payload } : { method: 'GET' })
    });
    assert.equal(response.statusCode, expected, `${url}: ${response.body}`);
    return response.json<T>();
  };
  const supplied = await api<{ data: { id: string } }>(
    '/api/v1/model-providers?scope=own',
    {
      providerKey: 'isolated-c-real',
      name: '应用权限真实验收',
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey
    },
    201
  );
  const model = await api<{ data: { id: string } }>(
    '/api/v1/models?scope=own',
    {
      providerId: supplied.data.id,
      modelId: 'isolated-c-real',
      upstreamModelId: 'isolated-c-real',
      name: provider.model.name,
      protocol: 'openai.chat'
    },
    201
  );
  await api(`/api/v1/models/update?scope=own&id=${model.data.id}`, {
    contextLength: provider.model.contextLength,
    maxOutputTokens: 1024,
    protocolCapabilities: {
      'openai.chat': {
        parameterProfile: {
          revision: 'isolated-c-real-v1',
          controls: [],
          assistantReasoning:
            provider.model.reasoningReplayProtocol === 'assistant-reasoning-v1' ? 'replay' : 'omit'
        }
      }
    }
  });
  await api('/api/self/v1/models/default', { defaultModelId: model.data.id });
  const items = await api<{ item: { id: string; name: string } }[]>(
    '/api/v1/app-store/items?category=builtin-app'
  );
  const sessionItem = items.find((row) => row.item.name === '会话与消息');
  assert(sessionItem);
  const permissions = `/api/v1/app-store/items/${sessionItem.item.id}/permissions`;
  const mode = async (capability: string, next: 'allow' | 'deny') => {
    const snapshot = await api<{
      capabilities: { id: string; settingsRevision: number; definitionDigest: string }[];
    }>(permissions);
    const row = snapshot.capabilities.find((entry) => entry.id === capability);
    assert(row);
    await api(`${permissions}/mode`, {
      capability,
      mode: next,
      revision: row.settingsRevision,
      definitionDigest: row.definitionDigest
    });
  };
  for (const permission of ['sessions.read', 'sessions.create', 'sessions.send', 'sessions.manage'])
    await mode(permission, 'allow');
  const draft = await api<{ submissionToken: string }>('/api/v1/session-drafts', {}, 201);
  const body = {
    submissionToken: draft.submissionToken,
    kind: 'advance',
    modelId: model.data.id,
    text: '请只用一句中文回答：17 加 25 等于多少？不要调用工具，也不要创建任何文件。',
    executionOptions: { taskMode: 'execute', approvalMode: 'on_demand' }
  };
  await mode('sessions.send', 'deny');
  await api('/api/v1/session-inputs', body, 403);
  assert.equal(provider.calls.length, 0);
  report.deniedBeforeDispatch = true;
  await mode('sessions.send', 'allow');
  const accepted = await api<{ sessionId: string; inputId: string }>(
    '/api/v1/session-inputs',
    body,
    202
  );
  report.sessionId = accepted.sessionId;
  const runs = host.runtime.context.personalLocalRuns?.store;
  assert(runs);
  const deadline = Date.now() + 150_000;
  let status: string | undefined;
  while (Date.now() < deadline) {
    const detail = await api<{ session: { mainRunId: string | null } }>(
      `/api/v1/sessions/${accepted.sessionId}`
    );
    const run = detail.session.mainRunId ? await runs.getRun(detail.session.mainRunId) : null;
    status = run?.status;
    if (status && ['succeeded', 'failed', 'cancelled', 'exhausted'].includes(status)) break;
    await delay(500);
  }
  report.status = status ?? 'not-dispatched';
  report.realModel = provider.calls.some((call) => call.status === 'succeeded');
  assert.equal(status, 'succeeded');
  assert.equal(report.realModel, true);
  assert(
    provider.calls.some((call) => (call.billingReceipts ?? 0) > 0),
    'Real gateway billing receipt required'
  );
  const before = await api<{ items: unknown[] }>(
    `/api/v1/sessions/${accepted.sessionId}/items?limit=100`
  );
  assert(JSON.stringify(before.items).includes('42'), 'Actual model answer must contain 42');
  await mode('sessions.read', 'deny');
  await api(`/api/v1/sessions/${accepted.sessionId}`, undefined, 403);
  await mode('sessions.read', 'allow');
  const after = await api<{ items: unknown[] }>(
    `/api/v1/sessions/${accepted.sessionId}/items?limit=100`
  );
  assert.deepEqual(after.items, before.items);
  report.restoredOriginalHistory = true;
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  const closures = await Promise.allSettled([host?.close(), provider?.close()]);
  if (closures.every((result) => result.status === 'fulfilled')) {
    await rm(root, { recursive: true, force: true });
    report.cleaned = true;
  } else {
    report.passed = false;
    report.cleanupErrors = closures.flatMap((result) =>
      result.status === 'rejected'
        ? [result.reason instanceof Error ? result.reason.message : String(result.reason)]
        : []
    );
    report.retainedTemporaryDirectory = root;
    process.exitCode = 1;
  }
  await writeFile(join(evidence, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify({
      passed: report.passed,
      realModel: report.realModel,
      cleaned: report.cleaned,
      error: report.error,
      evidence
    })
  );
}
