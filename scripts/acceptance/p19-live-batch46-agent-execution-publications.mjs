import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 46 — Cordis-native agent execution publications over
// the assembled stack (docs/plans/2026-09-24-plugin-revision-cordis-design.md):
//
//  1. launch a real agent runtime session (legacy launch wire) and trigger a
//     tracked execution through it;
//  2. the frozen plugins read projects the run's sealed closure;
//  3. POST /plugins/revisions derives the NEXT approved publication from the
//     sealed closure (201, generation advances, chain supersede) while the
//     in-flight run keeps its own closure untouched;
//  4. a new trigger binds the latest approved derived publication (closure
//     digest equality proves the inheritance); a bogus publicationId honestly
//     404s (publication_not_found);
//  5. the frozen wire rejects {} with 400 and an unknown executionId with 404.
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch46-agent-execution-publications.mjs \
//       --url http://127.0.0.1:4312 --email p19-batch8@keeco.local

import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4312');
const email = flag('email', 'p19-batch8@keeco.local');
const password = process.env['KEECO_P19_PASSWORD'];
if (!password) {
  console.error('KEECO_P19_PASSWORD is required (dev system admin password)');
  process.exit(2);
}
const httpFetch = globalThis.fetch;
const runKey = randomUUID().slice(0, 8);

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};

async function call(method, path, cookie, body) {
  const response = await httpFetch(`${url}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // status-only assertions still apply
  }
  return { status: response.status, json };
}

const SHA256_TOKEN = /^sha256:[0-9a-f]{64}$/;

const login = await httpFetch(`${url}/api/v1/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password })
});
const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
if (login.status !== 200 || cookie === '') {
  fail(`login: ${login.status}`);
  process.exit(1);
}

// ---- setup: a local mock OpenAI provider so execution admission can really
// resolve a model route for this tenant
const mock = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: `batch46 mock reply ${runKey}` },
          finish_reason: 'stop'
        }
      ],
      usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 }
    })
  );
});
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const mockBase = `http://127.0.0.1:${mock.address().port}`;

const provider = await call('POST', '/api/v1/model-providers', cookie, {
  providerKey: `batch46-${runKey}`,
  name: `Batch46 Provider ${runKey}`,
  baseUrl: mockBase,
  apiKey: `sk-batch46-${runKey}`
});
if (provider.status !== 201) fail(`provider create: ${provider.status}`);
const providerId = provider.json?.['data']?.['id'] ?? '';
const model = await call('POST', '/api/v1/models', cookie, {
  providerId,
  modelId: `batch46/${runKey}`,
  upstreamModelId: `batch46-model-${runKey}`,
  name: { zh: `Batch46 Model ${runKey}` }
});
if (model.status !== 201) fail(`model create: ${model.status}`);
const modelId = model.json?.['data']?.['id'] ?? '';
const route = await call('POST', `/api/v1/models/routes?id=${modelId}`, cookie, {
  providerId,
  upstreamModelId: `batch46-model-${runKey}`
});
if (route.status !== 201) fail(`route create: ${route.status}`);

// ---- setup: a real agent with an installed release pin (the ONLY identity
// an execution admits), then a launched runtime session over it
const agent = await call('POST', '/api/v1/agents', cookie, {
  name: `batch46-agent-${runKey}`,
  spec: {
    apiVersion: 'agent.tlaic.io/v1alpha1',
    kind: 'Agent',
    metadata: { key: `batch46-agent-${runKey}`, name: `batch46-agent-${runKey}` },
    instructions: { system: 'You are a batch46 acceptance agent.', guardrails: [] },
    executionRequirements: { deploymentTarget: 'platform' }
  }
});
if (agent.status !== 201 || !agent.json?.['id']) fail(`agent setup: ${agent.status}`);
const agentId = agent.json?.['id'] ?? 'missing';

const draft = await call('GET', `/api/v1/agents/draft?agentId=${agentId}`, cookie);
if (draft.status !== 200 || typeof draft.json?.['version'] !== 'number') {
  fail(`draft read: ${draft.status} ${JSON.stringify(draft.json)}`);
}
const draftVersion = draft.json?.['version'] ?? 0;

const candidate = await call('POST', `/api/v1/agents/candidates/build?agentId=${agentId}`, cookie, {
  expectedDraftVersion: draftVersion
});
if (candidate.status !== 201 || !candidate.json?.['candidate']?.['id']) {
  fail(`native candidate build: ${candidate.status} ${JSON.stringify(candidate.json)}`);
}
const candidateId = candidate.json?.['candidate']?.['id'] ?? 'missing';

const admission = await call(
  'POST',
  `/api/v1/agents/candidates/admission-decisions?agentId=${agentId}&candidateId=${candidateId}`,
  cookie,
  {}
);
if (admission.status !== 201 || !admission.json?.['revision']?.['id']) {
  fail(`admission decision: ${admission.status} ${JSON.stringify(admission.json)}`);
}
const revisionId = admission.json?.['revision']?.['id'] ?? 'missing';

const release = await call('POST', `/api/v1/agents/releases?agentId=${agentId}`, cookie, {
  revisionId
});
if (release.status !== 201 || !release.json?.['id']) {
  fail(`release publish: ${release.status} ${JSON.stringify(release.json)}`);
}
const releaseId = release.json?.['id'] ?? 'missing';

const installation = await call('POST', '/api/v1/agent-installations', cookie, {
  agentId,
  releaseId
});
if (installation.status !== 201 || installation.json?.['status'] !== 'installed') {
  fail(`installation: ${installation.status} ${JSON.stringify(installation.json)}`);
}

const launch = await call('POST', `/api/self/v1/agent-center/agents/launch?id=${agentId}`, cookie);
if (launch.status !== 200 || launch.json?.['status'] !== 'ready') {
  fail(`agent launch: ${launch.status} ${JSON.stringify(launch.json)}`);
}
const context = launch.json?.['context'] ?? {};
const runtimeSessionId = context['runtimeSessionId'];
const triggerId = context['triggerId'] ?? '';
if (typeof runtimeSessionId !== 'string' || runtimeSessionId === '') {
  fail(`launch wire lacks runtimeSessionId: ${JSON.stringify(launch.json)}`);
}

// ---- 1. trigger a tracked execution through the session
const started = await call('POST', '/api/runtime/v1/agent-executions', cookie, {
  runtimeSessionId,
  triggerId,
  kind: 'manual',
  requestKey: `batch46-${runKey}-1`,
  payload: { question: `batch46 first run ${runKey}` }
});
if (started.status !== 201 || !started.json?.['id']) {
  fail(`agent execution start: ${started.status} ${JSON.stringify(started.json)}`);
}
const executionId = started.json?.['id'] ?? 'missing';

const detail = await call(
  'GET',
  `/api/runtime/v1/agent-executions/detail?executionID=${executionId}`,
  cookie
);
if (detail.status !== 200 || detail.json?.['id'] !== executionId) {
  fail(`agent execution detail: ${detail.status}`);
}

// ---- 2. the frozen plugins read projects the sealed closure
const pluginsBefore = await call(
  'GET',
  `/api/runtime/v1/agent-executions/plugins?executionID=${executionId}`,
  cookie
);
const closureBefore = pluginsBefore.json?.['revisionToken'] ?? '';
if (
  pluginsBefore.status !== 200 ||
  !Array.isArray(pluginsBefore.json?.['items']) ||
  !Array.isArray(pluginsBefore.json?.['availableItems'])
) {
  fail(`plugins read: ${pluginsBefore.status} ${JSON.stringify(pluginsBefore.json)}`);
}
if (!SHA256_TOKEN.test(String(closureBefore))) {
  fail(`plugins read closure token is not a sha256 digest: ${closureBefore}`);
}

// ---- frozen wire negatives
const reviseEmpty = await call(
  'POST',
  '/api/runtime/v1/agent-executions/plugins/revisions',
  cookie,
  {}
);
if (reviseEmpty.status !== 400) fail(`revise empty body: ${reviseEmpty.status}`);
const reviseUnknown = await call(
  'POST',
  '/api/runtime/v1/agent-executions/plugins/revisions',
  cookie,
  { executionId: 'aexec_absent_batch46' }
);
if (reviseUnknown.status !== 404) fail(`revise unknown execution: ${reviseUnknown.status}`);

// ---- 3. derive the next approved publication from the sealed closure
const first = await call('POST', '/api/runtime/v1/agent-executions/plugins/revisions', cookie, {
  executionId
});
if (first.status !== 201) {
  fail(`first derivation: ${first.status} ${JSON.stringify(first.json)}`);
}
const firstBody = first.json ?? {};
const firstRevision = Number(firstBody['revision']);
const firstToken = String(firstBody['revisionToken'] ?? '');
if (!Number.isInteger(firstRevision) || firstRevision < 2) {
  fail(`first derivation revision is not a generation advance: ${JSON.stringify(firstBody)}`);
}
if (!SHA256_TOKEN.test(firstToken)) fail(`first derivation token: ${firstToken}`);
if (!Array.isArray(firstBody['items']) || !Array.isArray(firstBody['availableItems'])) {
  fail(`first derivation wire lacks items/availableItems: ${JSON.stringify(firstBody)}`);
}

// The in-flight run keeps its own sealed closure: the frozen read is unchanged.
const pluginsAfter = await call(
  'GET',
  `/api/runtime/v1/agent-executions/plugins?executionID=${executionId}`,
  cookie
);
if (pluginsAfter.json?.['revisionToken'] !== closureBefore) {
  fail(
    `in-flight closure moved after derivation: ${closureBefore} -> ${pluginsAfter.json?.['revisionToken']}`
  );
}

// Second derivation seals the next generation (the chain supersedes in store).
const second = await call('POST', '/api/runtime/v1/agent-executions/plugins/revisions', cookie, {
  executionId
});
if (second.status !== 201) {
  fail(`second derivation: ${second.status} ${JSON.stringify(second.json)}`);
}
const secondRevision = Number(second.json?.['revision']);
const secondToken = String(second.json?.['revisionToken'] ?? '');
if (secondRevision !== firstRevision + 1) {
  fail(`generation did not advance by one: ${firstRevision} -> ${secondRevision}`);
}

// ---- 4. a new trigger binds the latest approved derived publication
const rebound = await call('POST', '/api/runtime/v1/agent-executions', cookie, {
  runtimeSessionId,
  triggerId,
  kind: 'manual',
  requestKey: `batch46-${runKey}-2`,
  payload: { question: `batch46 rebound run ${runKey}` }
});
if (rebound.status !== 201 || !rebound.json?.['id']) {
  fail(`rebound execution start: ${rebound.status} ${JSON.stringify(rebound.json)}`);
}
const reboundId = rebound.json?.['id'] ?? 'missing';
const reboundPlugins = await call(
  'GET',
  `/api/runtime/v1/agent-executions/plugins?executionID=${reboundId}`,
  cookie
);
if (reboundPlugins.status !== 200) fail(`rebound plugins read: ${reboundPlugins.status}`);
// The revalidated inherited closure is the LATEST approved derived
// publication's digest (the second derivation superseded the first).
if (reboundPlugins.json?.['revisionToken'] !== secondToken) {
  fail(
    `rebound run did not inherit the latest approved publication closure: ${reboundPlugins.json?.['revisionToken']} != ${secondToken}`
  );
}

// A bogus publication pin refuses honestly before any run is admitted.
const bogus = await call('POST', '/api/runtime/v1/agent-executions', cookie, {
  runtimeSessionId,
  triggerId,
  kind: 'manual',
  requestKey: `batch46-${runKey}-3`,
  payload: { question: `batch46 bogus pin ${runKey}` },
  publicationId: 'pub_absent_batch46'
});
if (bogus.status !== 404 || bogus.json?.['error']?.['code'] !== 'publication_not_found') {
  fail(`bogus publication pin: ${bogus.status} ${JSON.stringify(bogus.json)}`);
}

// ---- 5. cleanup: executions settle against the mock provider quickly; wait
// for a terminal state and cancel only while still active (cancel pins the
// driver version, which steps advance while running)
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);
for (const id of [executionId, reboundId]) {
  let settled = false;
  for (let attempt = 0; attempt < 20 && !settled; attempt += 1) {
    const before = await call(
      'GET',
      `/api/runtime/v1/agent-executions/detail?executionID=${id}`,
      cookie
    );
    const status = String(before.json?.['status'] ?? '');
    const version = Number(before.json?.['version']);
    if (before.status !== 200) {
      fail(`cleanup detail ${id}: ${before.status}`);
      break;
    }
    if (TERMINAL.has(status)) {
      settled = true;
      break;
    }
    const attemptCancel = await call(
      'POST',
      `/api/runtime/v1/agent-executions/cancel?executionID=${id}`,
      cookie,
      { expectedVersion: version }
    );
    if (attemptCancel.status === 200) {
      settled = String(attemptCancel.json?.['status']) === 'cancelled';
      break;
    }
    if (attemptCancel.status !== 409) {
      fail(`agent execution cancel ${id}: ${attemptCancel.status}`);
      break;
    }
    await new Promise((resolve) => delay(resolve, 1000));
  }
  if (!settled) fail(`agent execution ${id} did not reach a terminal state`);
}

mock.close();
if (failures > 0) {
  console.error(`P19 batch 46: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 46: agent execution publications verified against ${url} (run ${runKey})`);
