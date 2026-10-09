import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 16 — two runtime/self surfaces over the assembled
// stack:
//
//  1. runtime agent-executions: trigger creates a real tracked execution row
//     (201), detail/observation/result project its actual state, cancel
//     flips a pending row to cancelled (terminal replay → 404), the plugin
//     pin upsert + list round trip on a live execution, and the honest
//     400/404 shapes.
//  2. agent conversations + model specs: conversation create/list/detail/
//     update/pin/send-message/delete with the message and counter proven
//     through detail, and the center model-spec CRUD (create with derived id,
//     update, delete) plus the runtime config read.
//
// Exit 0 = every assertion held. Idempotent: unique run keys, conversations
// are deleted and executions end in their documented terminal state.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch16-executions-conversations.mjs \
//       --url http://127.0.0.1:4312 --email p19-batch8@keeco.local

import { randomUUID } from 'node:crypto';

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

// ================= runtime agent-executions =================
const triggered = await call('POST', '/api/runtime/v1/agent-executions', cookie, {
  agentId: `agent_batch16_${runKey}`,
  triggerKind: 'manual'
});
if (
  triggered.status !== 201 ||
  !triggered.json['id']?.startsWith('aexec_') ||
  triggered.json['agentId'] !== `agent_batch16_${runKey}` ||
  triggered.json['status'] !== 'pending' ||
  triggered.json['runtimeAuthority'] !== 'production'
) {
  fail(`agent-execution trigger: ${triggered.status} ${JSON.stringify(triggered.json)}`);
}
const execId = triggered.json['id'] ?? '';

const triggerNoAgent = await call('POST', '/api/runtime/v1/agent-executions', cookie, {});
if (triggerNoAgent.status !== 400) fail(`trigger no agentId: ${triggerNoAgent.status}`);

const detail = await call(
  'GET',
  `/api/runtime/v1/agent-executions/detail?executionID=${execId}`,
  cookie
);
if (detail.status !== 200 || detail.json['id'] !== execId) {
  fail(`agent-execution detail: ${detail.status}`);
}
const detailAbsent = await call(
  'GET',
  '/api/runtime/v1/agent-executions/detail?executionID=aexec_absent_batch16',
  cookie
);
if (detailAbsent.status !== 404) fail(`agent-execution detail absent: ${detailAbsent.status}`);

const observation = await call(
  'GET',
  `/api/runtime/v1/agent-executions/observation?executionID=${execId}`,
  cookie
);
if (
  observation.status !== 200 ||
  observation.json['execution']?.['id'] !== execId ||
  !Array.isArray(observation.json['events'])
) {
  fail(`agent-execution observation: ${observation.status}`);
}

const result = await call(
  'GET',
  `/api/runtime/v1/agent-executions/result?executionID=${execId}`,
  cookie
);
if (
  result.status !== 200 ||
  result.json['executionId'] !== execId ||
  result.json['status'] !== 'pending' ||
  result.json['result'] !== null
) {
  fail(`agent-execution result: ${result.status}`);
}

// plugin pin upsert + list on the live execution
const pinned = await call('POST', '/api/runtime/v1/agent-executions/plugins/revisions', cookie, {
  executionID: execId,
  pluginKey: 'keeco.batch16/probe',
  revision: 'rev-1'
});
if (
  pinned.status !== 200 ||
  !pinned.json['plugins']?.some(
    (p) => p['key'] === 'keeco.batch16/probe' && p['revision'] === 'rev-1'
  )
) {
  fail(`plugin pin upsert: ${pinned.status} ${JSON.stringify(pinned.json)}`);
}
const pinUpdated = await call(
  'POST',
  '/api/runtime/v1/agent-executions/plugins/revisions',
  cookie,
  {
    executionID: execId,
    pluginKey: 'keeco.batch16/probe',
    revision: 'rev-2'
  }
);
if (
  pinUpdated.status !== 200 ||
  !pinUpdated.json['plugins']?.some((p) => p['revision'] === 'rev-2')
) {
  fail(`plugin pin re-upsert: ${pinUpdated.status}`);
}
const pinListed = await call(
  'GET',
  `/api/runtime/v1/agent-executions/plugins?executionID=${execId}`,
  cookie
);
if (
  pinListed.status !== 200 ||
  !pinListed.json['plugins']?.some((p) => p['key'] === 'keeco.batch16/probe')
) {
  fail(`plugin pin list: ${pinListed.status}`);
}
const pinNoKey = await call('POST', '/api/runtime/v1/agent-executions/plugins/revisions', cookie, {
  executionID: execId
});
if (pinNoKey.status !== 400) fail(`plugin pin no key: ${pinNoKey.status}`);

const cancelled = await call(
  'POST',
  `/api/runtime/v1/agent-executions/cancel?executionID=${execId}`,
  cookie,
  {}
);
if (
  cancelled.status !== 200 ||
  cancelled.json['status'] !== 'cancelled' ||
  cancelled.json['cancelRequestedAt'] === null
) {
  fail(`agent-execution cancel: ${cancelled.status}`);
}
const cancelReplay = await call(
  'POST',
  `/api/runtime/v1/agent-executions/cancel?executionID=${execId}`,
  cookie,
  {}
);
if (cancelReplay.status !== 404) fail(`agent-execution cancel replay: ${cancelReplay.status}`);

// ================= agent conversations =================
const runtimeConfig = await call('GET', '/api/self/v1/agent/runtime-config', cookie);
if (
  runtimeConfig.status !== 200 ||
  runtimeConfig.json['streamingEnabled'] !== true ||
  typeof runtimeConfig.json['maxTokens'] !== 'number'
) {
  fail(`runtime-config: ${runtimeConfig.status}`);
}

const convCreated = await call('POST', '/api/self/v1/agent/conversations', cookie, {
  agentId: `agent_batch16_${runKey}`,
  agentName: 'Batch16 Agent',
  modelId: `batch16/${runKey}`,
  modelName: 'Batch16 Model',
  title: `Batch16 Conversation ${runKey}`
});
if (
  convCreated.status !== 201 ||
  !convCreated.json['id']?.startsWith('conv_') ||
  convCreated.json['title'] !== `Batch16 Conversation ${runKey}` ||
  !Array.isArray(convCreated.json['messages'])
) {
  fail(`conversation create: ${convCreated.status}`);
}
const convId = convCreated.json['id'] ?? '';

const convsListed = await call('POST', '/api/self/v1/agent/conversations/list', cookie, {});
if (!(convsListed.json?.['data'] ?? []).some((c) => c['id'] === convId)) {
  fail(`conversation list: ${convsListed.status}`);
}

const messageSent = await call(
  'POST',
  `/api/self/v1/agent/conversations/messages?id=${convId}`,
  cookie,
  { content: `batch16 message ${runKey}` }
);
if (messageSent.status !== 201 || messageSent.json['role'] !== 'user') {
  fail(`conversation message: ${messageSent.status}`);
}

const convDetail = await call(
  'GET',
  `/api/self/v1/agent/conversations/detail?id=${convId}`,
  cookie
);
if (
  convDetail.status !== 200 ||
  convDetail.json['messageCount'] !== 1 ||
  convDetail.json['lastMessage'] !== `batch16 message ${runKey}` ||
  !convDetail.json['messages']?.some((m) => m['content'] === `batch16 message ${runKey}`)
) {
  fail(`conversation detail: ${convDetail.status} ${JSON.stringify(convDetail.json)}`);
}
const convDetailAbsent = await call(
  'GET',
  '/api/self/v1/agent/conversations/detail?id=conv_absent_batch16',
  cookie
);
if (convDetailAbsent.status !== 404) fail(`conversation detail absent: ${convDetailAbsent.status}`);

const convUpdated = await call(
  'POST',
  `/api/self/v1/agent/conversations/update?id=${convId}`,
  cookie,
  { title: `Batch16 Renamed ${runKey}`, pinned: true }
);
if (
  convUpdated.status !== 200 ||
  convUpdated.json['title'] !== `Batch16 Renamed ${runKey}` ||
  convUpdated.json['pinned'] !== true
) {
  fail(`conversation update: ${convUpdated.status}`);
}

const convDeleted = await call(
  'POST',
  `/api/self/v1/agent/conversations/delete?id=${convId}`,
  cookie,
  {}
);
if (convDeleted.status !== 200 || convDeleted.json['status'] !== 'deleted') {
  fail(`conversation delete: ${convDeleted.status}`);
}
const convDeleteReplay = await call(
  'POST',
  `/api/self/v1/agent/conversations/delete?id=${convId}`,
  cookie,
  {}
);
if (convDeleteReplay.status !== 404) fail(`conversation delete replay: ${convDeleteReplay.status}`);

// ================= center model-specs =================
const specBase = `batch16-model-${runKey}`;
const specCreated = await call('POST', '/api/center/v1/model-specs', cookie, {
  vendor: 'Batch16',
  publisher: 'KeeCo',
  officialName: `Batch16 Official ${runKey}`,
  baseModelName: specBase,
  displayName: `Batch16 Spec ${runKey}`,
  contextWindow: 131072,
  maxOutput: 16384
});
if (
  specCreated.status !== 201 ||
  specCreated.json['baseModelName'] !== specBase ||
  specCreated.json['contextWindow'] !== 131072
) {
  fail(`model-spec create: ${specCreated.status}`);
}
const specId = specCreated.json['id'] ?? '';
const specNoBase = await call('POST', '/api/center/v1/model-specs', cookie, {});
if (specNoBase.status !== 400) fail(`model-spec no base: ${specNoBase.status}`);

const specsListed = await call('GET', '/api/center/v1/model-specs', cookie);
if (!(specsListed.json?.['data'] ?? []).some((s) => s['id'] === specId)) {
  fail(`model-spec list: ${specsListed.status}`);
}

const specUpdated = await call('POST', `/api/center/v1/model-specs/update?id=${specId}`, cookie, {
  displayName: `Batch16 Spec Renamed ${runKey}`,
  contextWindow: 262144
});
if (
  specUpdated.status !== 200 ||
  specUpdated.json['displayName'] !== `Batch16 Spec Renamed ${runKey}` ||
  specUpdated.json['contextWindow'] !== 262144
) {
  fail(`model-spec update: ${specUpdated.status}`);
}

const specDeleted = await call(
  'POST',
  `/api/center/v1/model-specs/delete?id=${specId}`,
  cookie,
  {}
);
if (specDeleted.status !== 200 || specDeleted.json['status'] !== 'deleted') {
  fail(`model-spec delete: ${specDeleted.status}`);
}

if (failures > 0) {
  console.error(`P19 batch 16: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  `P19 batch 16: runtime agent-executions + agent conversations + model specs against ${url} (run ${runKey})`
);
