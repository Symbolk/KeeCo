import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 18 — the agent executions surface and the self agent
// conversation surface over the assembled stack:
//
//  1. agent-executions (runtime): trigger a tracked execution against a real
//     agent, detail/observation/result project its state, plugin revision
//     pins write and read back, cancel moves terminal (re-cancel 404s).
//  2. agent conversations (self): runtime-config read, conversation create
//     → list → detail → update (title/pinned) → message append (visible in
//     detail) → delete (detail 404s after).
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch18-agent-executions.mjs \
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

// ---- setup: a real agent (agents domain claimed in batch 8)
const agent = await call('POST', '/api/v1/agents', cookie, { name: `batch18-agent-${runKey}` });
if (agent.status !== 201 || !agent.json?.['id']) fail(`agent setup: ${agent.status}`);
const agentId = agent.json?.['id'] ?? 'missing';

// ================= agent executions =================
const started = await call('POST', '/api/runtime/v1/agent-executions', cookie, {
  agentId,
  triggerKind: 'manual'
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
const detailAbsent = await call(
  'GET',
  '/api/runtime/v1/agent-executions/detail?executionID=aexec_absent_batch18',
  cookie
);
if (detailAbsent.status !== 404) fail(`agent execution detail unknown: ${detailAbsent.status}`);
const detailMissing = await call('GET', '/api/runtime/v1/agent-executions/detail', cookie);
if (detailMissing.status !== 400)
  fail(`agent execution detail missing id: ${detailMissing.status}`);

const observation = await call(
  'GET',
  `/api/runtime/v1/agent-executions/observation?executionID=${executionId}`,
  cookie
);
if (
  observation.status !== 200 ||
  observation.json?.['execution']?.['id'] !== executionId ||
  !Array.isArray(observation.json?.['events'])
) {
  fail(`agent execution observation: ${observation.status}`);
}

const result = await call(
  'GET',
  `/api/runtime/v1/agent-executions/result?executionID=${executionId}`,
  cookie
);
if (result.status !== 200 || result.json?.['executionId'] !== executionId) {
  fail(`agent execution result: ${result.status}`);
}

// plugin revision pins: write then read back
const pin = await call('POST', '/api/runtime/v1/agent-executions/plugins/revisions', cookie, {
  executionID: executionId,
  pluginKey: `batch18-plugin-${runKey}`,
  revision: `rev-${runKey}`
});
if (
  pin.status !== 200 ||
  !(pin.json?.['plugins'] ?? []).some((p) => p['key'] === `batch18-plugin-${runKey}`)
) {
  fail(`plugin pin write: ${pin.status} ${JSON.stringify(pin.json)}`);
}
const pins = await call(
  'GET',
  `/api/runtime/v1/agent-executions/plugins?executionID=${executionId}`,
  cookie
);
if (
  pins.status !== 200 ||
  !(pins.json?.['plugins'] ?? []).some(
    (p) => p['key'] === `batch18-plugin-${runKey}` && p['revision'] === `rev-${runKey}`
  )
) {
  fail(`plugin pins read-back: ${pins.status}`);
}

// cancel moves terminal; re-cancel honestly 404s
const cancelled = await call(
  'POST',
  `/api/runtime/v1/agent-executions/cancel?executionID=${executionId}`,
  cookie
);
if (cancelled.status !== 200 || cancelled.json?.['status'] !== 'cancelled') {
  fail(`agent execution cancel: ${cancelled.status}`);
}
const cancelAgain = await call(
  'POST',
  `/api/runtime/v1/agent-executions/cancel?executionID=${executionId}`,
  cookie
);
if (cancelAgain.status !== 404) fail(`agent execution re-cancel: ${cancelAgain.status}`);

// ================= agent conversations (self) =================
const runtimeConfig = await call('GET', '/api/self/v1/agent/runtime-config', cookie);
if (runtimeConfig.status !== 200 || typeof runtimeConfig.json?.['streamingEnabled'] !== 'boolean') {
  fail(`runtime-config: ${runtimeConfig.status}`);
}

const conversation = await call('POST', '/api/self/v1/agent/conversations', cookie, {
  agentId,
  agentName: `batch18-agent-${runKey}`,
  modelId: 'batch18-model',
  modelName: 'batch18 model',
  title: `batch18 conv ${runKey}`
});
if (conversation.status !== 201 || !conversation.json?.['id']) {
  fail(`conversation create: ${conversation.status} ${JSON.stringify(conversation.json)}`);
}
const conversationId = conversation.json?.['id'] ?? 'missing';

const convList = await call('POST', '/api/self/v1/agent/conversations/list', cookie, {});
if (
  convList.status !== 200 ||
  !(convList.json?.['data'] ?? []).some((c) => c['id'] === conversationId)
) {
  fail(`conversation list: ${convList.status}`);
}

const convDetail = await call(
  'GET',
  `/api/self/v1/agent/conversations/detail?id=${conversationId}`,
  cookie
);
if (
  convDetail.status !== 200 ||
  convDetail.json?.['id'] !== conversationId ||
  !Array.isArray(convDetail.json?.['messages'])
) {
  fail(`conversation detail: ${convDetail.status}`);
}

const convUpdate = await call(
  'POST',
  `/api/self/v1/agent/conversations/update?id=${conversationId}`,
  cookie,
  { title: `batch18 conv renamed ${runKey}`, pinned: true }
);
if (
  convUpdate.status !== 200 ||
  convUpdate.json?.['title'] !== `batch18 conv renamed ${runKey}` ||
  convUpdate.json?.['pinned'] !== true
) {
  fail(`conversation update: ${convUpdate.status} ${JSON.stringify(convUpdate.json)}`);
}

const message = await call(
  'POST',
  `/api/self/v1/agent/conversations/messages?id=${conversationId}`,
  cookie,
  { content: `batch18 message ${runKey}` }
);
if (message.status !== 201 || message.json?.['role'] !== 'user') {
  fail(`conversation message: ${message.status}`);
}
const detailAfter = await call(
  'GET',
  `/api/self/v1/agent/conversations/detail?id=${conversationId}`,
  cookie
);
if (
  detailAfter.status !== 200 ||
  !(detailAfter.json?.['messages'] ?? []).some((m) => m['id'] === message.json?.['id'])
) {
  fail('conversation message read-back');
}

const convDelete = await call(
  'POST',
  `/api/self/v1/agent/conversations/delete?id=${conversationId}`,
  cookie
);
if (convDelete.status !== 200 || convDelete.json?.['status'] !== 'deleted') {
  fail(`conversation delete: ${convDelete.status}`);
}
const detailGone = await call(
  'GET',
  `/api/self/v1/agent/conversations/detail?id=${conversationId}`,
  cookie
);
if (detailGone.status !== 404) fail(`conversation detail after delete: ${detailGone.status}`);

if (failures > 0) {
  console.error(`P19 batch 18: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  `P19 batch 18: agent executions + conversations verified against ${url} (run ${runKey})`
);
