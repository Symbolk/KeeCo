import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 25 — the API-key gateway surface (/api/gateway/v1/*),
// LIVE STACK. Batch 25 composes the Bearer-key inference plane next to the
// session-authenticated self gateway: model list + chat completions proxy
// through the same verified dispatch resolution, keyed by a real gateway API
// key created over the self surface.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch25-gateway-key-surface.mjs \
//       --url http://127.0.0.1:4313 --email p19-batch8@keeco.local
//
// Assertions:
//   - a real gateway API key (created via /api/self/v1/gateway/api-keys)
//     admits GET /api/gateway/v1/models: the OpenAI list envelope contains
//     the batch model (a mock provider + model + route is composed first,
//     same caliber as batch 14);
//   - the same key admits POST /api/gateway/v1/chat/completions: a REAL
//     inference call round-trips the mock provider reply into the
//     chat.completion envelope with usage;
//   - admission fails closed: no header and a garbage token both 401
//     invalid_api_key; after revocation the key 401s;
//   - method/contract honesty: GET on the POST route 405s; uncomposed
//     protocol variants (responses, embeddings, anthropic messages, gemini
//     generateContent) answer 503 gateway_protocol_unavailable; the bare
//     anthropic BaseURL prefixes answer 404.
//
// Exit 0 = every assertion held. Idempotent: unique run keys; the gateway
// key is revoked at the end (documented terminal state).

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4313');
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

async function call(method, path, cookie, body, extraHeaders = {}) {
  const response = await httpFetch(`${url}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...extraHeaders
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

// ---- setup: mock provider + catalog rows + a real gateway API key --------
const mock = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: `batch25 mock reply ${runKey}` },
          finish_reason: 'stop'
        }
      ],
      usage: { prompt_tokens: 5, completion_tokens: 6, total_tokens: 11 }
    })
  );
});
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const mockBase = `http://127.0.0.1:${mock.address().port}`;

const provider = await call('POST', '/api/v1/model-providers', cookie, {
  providerKey: `batch25-${runKey}`,
  name: `Batch25 Provider ${runKey}`,
  baseUrl: mockBase,
  apiKey: `sk-batch25-${runKey}`
});
if (provider.status !== 201) {
  fail(`provider create: ${provider.status}`);
  process.exit(1);
}
const providerId = provider.json['data']?.['id'] ?? '';
const model = await call('POST', '/api/v1/models', cookie, {
  providerId,
  modelId: `batch25/${runKey}`,
  upstreamModelId: `batch25-model-${runKey}`,
  name: { zh: `Batch25 Model ${runKey}` }
});
if (model.status !== 201) {
  fail(`model create: ${model.status}`);
  process.exit(1);
}
const modelId = model.json['data']?.['id'] ?? '';
const route = await call('POST', `/api/v1/models/routes?id=${modelId}`, cookie, {
  providerId,
  upstreamModelId: `batch25-model-${runKey}`
});
if (route.status !== 201) {
  fail(`route create: ${route.status}`);
  process.exit(1);
}

const keyName = `batch25-key-${runKey}`;
const keyCreated = await call('POST', '/api/self/v1/gateway/api-keys', cookie, {
  name: keyName
});
if (keyCreated.status !== 201 || typeof keyCreated.json?.['token'] !== 'string') {
  fail(`gateway key create: ${keyCreated.status}`);
  process.exit(1);
}
const keyId = keyCreated.json['id'] ?? '';
const token = keyCreated.json['token'];
const authz = { authorization: `Bearer ${token}` };

// ---- model list: key admits, envelopes match ------------------------------
const models = await call('GET', '/api/gateway/v1/models', undefined, undefined, authz);
if (
  models.status !== 200 ||
  models.json?.['object'] !== 'list' ||
  !Array.isArray(models.json?.['data']) ||
  !models.json['data'].some((m) => m?.['id'] === modelId)
) {
  fail(`gateway models: ${models.status} ${JSON.stringify(models.json).slice(0, 200)}`);
}

// ---- inference: real dispatch round trip ----------------------------------
const chat = await call(
  'POST',
  '/api/gateway/v1/chat/completions',
  undefined,
  { model: `batch25/${runKey}`, messages: [{ role: 'user', content: 'gateway probe' }] },
  authz
);
if (
  chat.status !== 200 ||
  chat.json?.['object'] !== 'chat.completion' ||
  chat.json?.['choices']?.[0]?.['message']?.['content'] !== `batch25 mock reply ${runKey}` ||
  chat.json?.['usage']?.['total_tokens'] !== 11
) {
  fail(`gateway chat: ${chat.status} ${JSON.stringify(chat.json).slice(0, 240)}`);
}
const chatNoModel = await call(
  'POST',
  '/api/gateway/v1/chat/completions',
  undefined,
  { messages: [{ role: 'user', content: 'x' }] },
  authz
);
if (chatNoModel.status !== 400) fail(`gateway chat no model: ${chatNoModel.status}`);

// ---- admission fails closed ----------------------------------------------
const noHeader = await call('GET', '/api/gateway/v1/models');
if (noHeader.status !== 401 || noHeader.json?.['error']?.['code'] !== 'invalid_api_key') {
  fail(`gateway models no header: ${noHeader.status}`);
}
const badToken = await call('GET', '/api/gateway/v1/models', undefined, undefined, {
  authorization: 'Bearer gk_garbage'
});
if (badToken.status !== 401 || badToken.json?.['error']?.['code'] !== 'invalid_api_key') {
  fail(`gateway models garbage token: ${badToken.status}`);
}

// ---- method/contract honesty ----------------------------------------------
const getChat = await call('GET', '/api/gateway/v1/chat/completions', undefined, undefined, authz);
if (getChat.status !== 405) fail(`GET chat/completions: ${getChat.status}`);

for (const [method, path] of [
  ['GET', '/api/gateway/v1/responses'],
  ['POST', '/api/gateway/v1/responses'],
  ['GET', '/api/gateway/v1/embeddings'],
  ['POST', '/api/gateway/v1/embeddings'],
  ['GET', '/api/gateway/anthropic/v1/messages'],
  ['POST', '/api/gateway/anthropic/v1/messages'],
  ['POST', '/api/gateway/v1/models/gemini-pro:generateContent']
]) {
  const res = await call(method, path, undefined, method === 'POST' ? {} : undefined, authz);
  if (res.status !== 503 || res.json?.['error']?.['code'] !== 'gateway_protocol_unavailable') {
    fail(`${method} ${path}: ${res.status} ${JSON.stringify(res.json).slice(0, 160)}`);
  }
}

for (const path of ['/api/gateway/anthropic', '/api/gateway/anthropic/v1']) {
  const res = await call('GET', path, undefined, undefined, authz);
  if (res.status !== 404) fail(`GET ${path}: ${res.status}`);
}

// ---- revocation seals the key ---------------------------------------------
const revoked = await call('POST', '/api/self/v1/gateway/api-keys/delete', cookie, {
  id: keyId
});
if (revoked.status !== 200) fail(`gateway key revoke: ${revoked.status}`);
const afterRevoke = await call('GET', '/api/gateway/v1/models', undefined, undefined, authz);
if (afterRevoke.status !== 401) fail(`gateway models after revoke: ${afterRevoke.status}`);

mock.close();

if (failures) {
  console.error(`P19 batch 25: ${failures} assertion(s) failed`);
  process.exit(1);
}
console.log(`P19 batch 25: API-key gateway surface verified against ${url}`);
