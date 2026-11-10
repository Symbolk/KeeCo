import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 16 — the workflow executions surface over the
// assembled stack: trigger a real execution row against a real workflow,
// list/detail/observation/result project its actual state, cancel moves it
// terminal (second cancel honestly 404s), and the effects/signals/
// question-answer trio answer the documented bounded 503 (workflow runtime
// adapters not composed — the honest boundary). Exit 0 = every assertion
// held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch16-executions.mjs \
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

// ---- setup: a real workflow (setup only; workflows domain claimed in
// batch 13)
const workflow = await call('POST', '/api/v1/workflows', cookie, {
  name: `batch16-workflow-${runKey}`
});
if (workflow.status !== 201 || !workflow.json?.['id']) fail(`workflow setup: ${workflow.status}`);
const workflowId = workflow.json?.['id'] ?? 'missing';

// ---- trigger + projections
const started = await call('POST', '/api/runtime/v1/executions', cookie, { workflowId });
if (started.status !== 201 || !started.json?.['id']) {
  fail(`execution start: ${started.status} ${JSON.stringify(started.json)}`);
}
const executionId = started.json?.['id'] ?? 'missing';

const listed = await call('GET', '/api/runtime/v1/executions', cookie);
if (
  listed.status !== 200 ||
  !(listed.json?.['items'] ?? []).some((item) => item['id'] === executionId)
) {
  fail(`executions list: ${listed.status}`);
}

const detail = await call(
  'GET',
  `/api/runtime/v1/executions/detail?executionID=${executionId}`,
  cookie
);
if (detail.status !== 200 || detail.json?.['id'] !== executionId) {
  fail(`execution detail: ${detail.status}`);
}
const detailAbsent = await call(
  'GET',
  '/api/runtime/v1/executions/detail?executionID=wexec_absent_batch16',
  cookie
);
if (detailAbsent.status !== 404) fail(`execution detail unknown: ${detailAbsent.status}`);

const observation = await call(
  'GET',
  `/api/runtime/v1/executions/observation?executionID=${executionId}`,
  cookie
);
if (
  observation.status !== 200 ||
  observation.json?.['execution']?.['id'] !== executionId ||
  !Array.isArray(observation.json?.['events'])
) {
  fail(`execution observation: ${observation.status}`);
}

const result = await call(
  'GET',
  `/api/runtime/v1/executions/result?executionID=${executionId}`,
  cookie
);
if (result.status !== 200 || result.json?.['executionId'] !== executionId) {
  fail(`execution result: ${result.status}`);
}

// ---- cancel: first moves terminal, second honestly 404s
const cancelled = await call('POST', '/api/runtime/v1/executions/cancel', cookie, {
  executionID: executionId
});
if (cancelled.status !== 200 || cancelled.json?.['status'] !== 'cancelled') {
  fail(`execution cancel: ${cancelled.status}`);
}
const cancelAgain = await call('POST', '/api/runtime/v1/executions/cancel', cookie, {
  executionID: executionId
});
if (cancelAgain.status !== 404) fail(`execution re-cancel terminal: ${cancelAgain.status}`);

// ---- honest boundaries: workflow runtime adapters not composed
for (const [method, path, code] of [
  ['GET', '/api/runtime/v1/executions/effects/resolve', 'effects_unavailable'],
  ['POST', '/api/runtime/v1/executions/effects/resolve', 'effects_unavailable'],
  ['POST', '/api/runtime/v1/executions/signals', 'signals_unavailable'],
  ['POST', '/api/runtime/v1/executions/question-answer', 'signals_unavailable']
]) {
  const res = await call(method, path, cookie, method === 'POST' ? {} : undefined);
  if (res.status !== 503 || res.json?.['error']?.['code'] !== code) {
    fail(`${method} ${path} honest boundary: ${res.status}`);
  }
}

if (failures > 0) {
  console.error(`P19 batch 16: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 16: workflow executions surface verified against ${url} (run ${runKey})`);
