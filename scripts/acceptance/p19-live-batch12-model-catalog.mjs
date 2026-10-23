import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 12 — the model-catalog write surface over the
// assembled stack, with a locally spun mock OpenAI-style provider:
//
//  - platform admin: provider create/update/delete with masked credential
//    readback, REAL model discovery through the mock /v1/models endpoint
//    (both the body-addressed and query-addressed variants), a REAL protocol
//    check through the mock /v1/chat/completions (recorded as passed, then
//    read back through protocol-checks), model CRUD on the created provider,
//    manual route create/update/delete on the created model, and grant
//    create/delete.
//  - user scope (/api/self/v1): model detail, own-provider CRUD with
//    discovery, own-model CRUD, and the runtime model preference round trip.
//
// Every created row is addressed by a unique run key and torn down at the
// end; the imported platform catalog is only ever read.
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch12-model-catalog.mjs \
//       --url http://127.0.0.1:4312 --email p19-batch8@keeco.local

import { createServer } from 'node:http';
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

// ================= mock OpenAI-style provider =================
const mock = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        data: [
          { id: `batch12-model-${runKey}`, owned_by: 'batch12' },
          { id: `batch12-model-b-${runKey}`, owned_by: 'batch12' }
        ]
      })
    );
    return;
  }
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': `req-${runKey}` });
    res.end('{}');
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end('{"error":{"message":"not found"}}');
});
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const mockBase = `http://127.0.0.1:${mock.address().port}`;

// ================= platform admin: provider =================
const providerCreated = await call('POST', '/api/v1/model-providers', cookie, {
  providerKey: `batch12-${runKey}`,
  name: `Batch12 Provider ${runKey}`,
  baseUrl: mockBase,
  apiKey: `sk-batch12-${runKey}`,
  rpmLimit: 600,
  tpmLimit: 1_000_000
});
if (
  providerCreated.status !== 201 ||
  !providerCreated.json['data']?.['id'] ||
  providerCreated.json['data']['providerKey'] !== `batch12-${runKey}` ||
  providerCreated.json['data']['baseUrl'] !== mockBase
) {
  fail(`provider create: ${providerCreated.status} ${JSON.stringify(providerCreated.json)}`);
}
const providerView = providerCreated.json['data'] ?? {};
if (JSON.stringify(providerView).includes(`sk-batch12-${runKey}`)) {
  fail('provider view leaks the api key');
}
const providerId = providerView['id'] ?? '';

const providerUpdated = await call(
  'POST',
  `/api/v1/model-providers/update?id=${providerId}`,
  cookie,
  { name: `Batch12 Renamed ${runKey}`, rpmLimit: 1200 }
);
if (
  providerUpdated.status !== 200 ||
  providerUpdated.json['data']['name'] !== `Batch12 Renamed ${runKey}` ||
  providerUpdated.json['data']['rpmLimit'] !== 1200
) {
  fail(`provider update: ${providerUpdated.status}`);
}
const providerUpdateNoId = await call('POST', '/api/v1/model-providers/update', cookie, {
  name: 'x'
});
if (providerUpdateNoId.status !== 400) fail(`provider update no id: ${providerUpdateNoId.status}`);

const providersListed = await call('GET', '/api/v1/model-providers', cookie);
if (
  providersListed.status !== 200 ||
  !(providersListed.json['data'] ?? []).some((p) => p['id'] === providerId)
) {
  fail(`provider list: ${providersListed.status}`);
}

// ================= discovery (both call shapes) =================
const discovered = await call('POST', '/api/v1/model-providers/discover-models', cookie, {
  providerId
});
const discoveredIds = (discovered.json?.['data'] ?? []).map((m) => m['id']);
if (
  discovered.status !== 200 ||
  !discoveredIds.includes(`batch12-model-${runKey}`) ||
  !discoveredIds.includes(`batch12-model-b-${runKey}`) ||
  !Array.isArray(discovered.json['models'])
) {
  fail(`provider discover-models: ${discovered.status} ${JSON.stringify(discovered.json)}`);
}
const checked = await call(
  'POST',
  `/api/v1/model-providers/models/check?id=${providerId}`,
  cookie,
  {}
);
if (
  checked.status !== 200 ||
  !(checked.json?.['data'] ?? []).some((m) => m['id'] === `batch12-model-${runKey}`)
) {
  fail(`provider models/check: ${checked.status}`);
}

// ================= protocol check (real probe against the mock) =================
const protocolCheck = await call(
  'POST',
  `/api/v1/model-providers/protocols/check?id=${providerId}&protocol=openai.chat`,
  cookie,
  {}
);
if (
  protocolCheck.status !== 200 ||
  protocolCheck.json['data']['status'] !== 'passed' ||
  protocolCheck.json['data']['protocol'] !== 'openai.chat'
) {
  fail(`protocol check: ${protocolCheck.status} ${JSON.stringify(protocolCheck.json)}`);
}
const protocolChecksListed = await call(
  'GET',
  `/api/v1/model-providers/protocol-checks?id=${providerId}`,
  cookie
);
if (
  protocolChecksListed.status !== 200 ||
  !(protocolChecksListed.json['data'] ?? []).some(
    (c) => c['protocol'] === 'openai.chat' && c['status'] === 'passed'
  )
) {
  fail(`protocol-checks list: ${protocolChecksListed.status}`);
}
const protocolCheckMissing = await call(
  'POST',
  `/api/v1/model-providers/protocols/check?id=${providerId}`,
  cookie,
  {}
);
if (protocolCheckMissing.status !== 400)
  fail(`protocol check no protocol: ${protocolCheckMissing.status}`);

// ================= platform admin: model + routes + grant =================
const modelCreated = await call('POST', '/api/v1/models', cookie, {
  providerId,
  modelId: `batch12/${runKey}`,
  upstreamModelId: `batch12-model-${runKey}`,
  name: { zh: `Batch12 Model ${runKey}` },
  modelTypes: ['文本生成'],
  contextLength: 8192,
  pricing: { currency: 'CNY', inputPer1k: '0.0010', outputPer1k: '0.0020' }
});
if (modelCreated.status !== 201 || !modelCreated.json['data']?.['id']) {
  fail(`model create: ${modelCreated.status} ${JSON.stringify(modelCreated.json)}`);
}
const modelId = modelCreated.json['data']?.['id'] ?? '';

const modelUpdated = await call('POST', `/api/v1/models/update?id=${modelId}`, cookie, {
  displayName: `Batch12 Model Renamed ${runKey}`
});
if (
  modelUpdated.status !== 200 ||
  modelUpdated.json['data']['displayName'] !== `Batch12 Model Renamed ${runKey}`
) {
  fail(`model update: ${modelUpdated.status}`);
}
const modelsListed = await call('GET', '/api/v1/models', cookie);
if (!(modelsListed.json['data'] ?? []).some((m) => m['id'] === modelId)) {
  fail('model list does not contain the created row');
}

const routeCreated = await call('POST', `/api/v1/models/routes?id=${modelId}`, cookie, {
  providerId,
  upstreamModelId: `batch12-model-${runKey}`,
  priority: 5,
  weight: 100
});
if (routeCreated.status !== 201 || !routeCreated.json['data']?.['id']) {
  fail(`route create: ${routeCreated.status} ${JSON.stringify(routeCreated.json)}`);
}
const routeId = routeCreated.json['data']?.['id'] ?? '';
const routesListed = await call('GET', `/api/v1/models/routes?id=${modelId}`, cookie);
if (!(routesListed.json['data'] ?? []).some((r) => r['id'] === routeId)) {
  fail(`routes list: ${routesListed.status}`);
}
const routeUpdated = await call('POST', `/api/v1/model-routes/update?routeId=${routeId}`, cookie, {
  priority: 9
});
if (routeUpdated.status !== 200 || routeUpdated.json['data']['priority'] !== 9) {
  fail(`route update: ${routeUpdated.status}`);
}

// Preference while the route is live and the provider credentialed — the
// service resolves the identifier (public modelId, not the row uuid) end to
// end: identifier → authorized model → usable route → active provider.
const adminPreference = await call('POST', '/api/self/v1/runtime/model-preference/update', cookie, {
  modelScope: 'personal',
  defaultModelId: `batch12/${runKey}`
});
if (
  adminPreference.status !== 200 ||
  adminPreference.json['data']['defaultModelId'] !== `batch12/${runKey}`
) {
  fail(`admin model preference: ${adminPreference.status} ${JSON.stringify(adminPreference.json)}`);
}
const routeDeleted = await call(
  'POST',
  `/api/v1/model-routes/delete?routeId=${routeId}`,
  cookie,
  {}
);
if (routeDeleted.status !== 200 || routeDeleted.json['data']['status'] !== 'deleted') {
  fail(`route delete: ${routeDeleted.status}`);
}

const grantCreated = await call('POST', '/api/v1/model-grants', cookie, {
  modelCatalogId: modelId,
  scope: 'tenant',
  subjectId: 'local'
});
if (grantCreated.status !== 201 || !grantCreated.json['data']?.['id']) {
  fail(`grant create: ${grantCreated.status}`);
}
const grantId = grantCreated.json['data']?.['id'] ?? '';
const grantsListed = await call('GET', '/api/v1/model-grants', cookie);
if (!(grantsListed.json['data'] ?? []).some((g) => g['id'] === grantId)) {
  fail('grant list does not contain the created grant');
}
const grantDeleted = await call('POST', `/api/v1/model-grants/delete?id=${grantId}`, cookie, {});
if (grantDeleted.status !== 200 || grantDeleted.json['data']['status'] !== 'deleted') {
  fail(`grant delete: ${grantDeleted.status}`);
}

// ================= user scope (a non-admin member) =================
// Admin actors always operate in platform scope (requiredScope), so the
// own-surface semantics need a real member: own providers/models carry the
// creator's owner id and stay invisible to the platform list.
const memberCreated = await call('POST', '/api/v1/users', cookie, {
  email: `batch12-member-${runKey}@keeco.local`,
  displayName: `Batch12 Member ${runKey}`,
  password: 'batch12-member-password'
});
if (memberCreated.status !== 201 || !memberCreated.json['id']) {
  fail(`member create: ${memberCreated.status}`);
}
const memberId = memberCreated.json['id'] ?? '';
const memberLogin = await httpFetch(`${url}/api/v1/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    email: `batch12-member-${runKey}@keeco.local`,
    password: 'batch12-member-password'
  })
});
const memberCookie = memberLogin.headers.get('set-cookie')?.split(';')[0] ?? '';
if (memberLogin.status !== 200 || memberCookie === '') {
  fail(`member login: ${memberLogin.status}`);
}

const selfModels = await call('GET', '/api/self/v1/models', memberCookie);
if (selfModels.status !== 200 || !Array.isArray(selfModels.json['data'])) {
  fail(`self models: ${selfModels.status}`);
}
const detail = await call('GET', `/api/self/v1/models/detail?modelId=${modelId}`, cookie);
if (
  detail.status !== 200 ||
  detail.json['data']?.['displayName'] !== `Batch12 Model Renamed ${runKey}`
) {
  fail(`self model detail: ${detail.status}`);
}
const detailMissing = await call('GET', '/api/self/v1/models/detail', cookie);
if (detailMissing.status !== 400) fail(`self model detail no id: ${detailMissing.status}`);

const ownProvider = await call('POST', '/api/self/v1/maas/providers', memberCookie, {
  providerKey: `batch12-own-${runKey}`,
  name: `Batch12 Own Provider ${runKey}`,
  baseUrl: mockBase,
  apiKey: `sk-own-${runKey}`
});
if (ownProvider.status !== 201 || !ownProvider.json['data']?.['id']) {
  fail(`own provider create: ${ownProvider.status} ${JSON.stringify(ownProvider.json)}`);
}
const ownProviderId = ownProvider.json['data']?.['id'] ?? '';
// The member's provider is invisible to the admin's platform list (own scope).
const platformSeesOwn = await call('GET', '/api/v1/model-providers', cookie);
if ((platformSeesOwn.json['data'] ?? []).some((p) => p['id'] === ownProviderId)) {
  fail('own provider leaked into the platform list');
}
const ownProviderUpdated = await call(
  'POST',
  `/api/self/v1/maas/providers/update?id=${ownProviderId}`,
  memberCookie,
  { name: `Batch12 Own Renamed ${runKey}` }
);
if (
  ownProviderUpdated.status !== 200 ||
  ownProviderUpdated.json['data']['name'] !== `Batch12 Own Renamed ${runKey}`
) {
  fail(`own provider update: ${ownProviderUpdated.status}`);
}
const ownDiscovered = await call(
  'POST',
  '/api/self/v1/maas/providers/discover-models',
  memberCookie,
  { providerId: ownProviderId }
);
if (
  ownDiscovered.status !== 200 ||
  !(ownDiscovered.json?.['data'] ?? []).some((m) => m['id'] === `batch12-model-${runKey}`)
) {
  fail(`own provider discovery: ${ownDiscovered.status} ${JSON.stringify(ownDiscovered.json)}`);
}

const ownModel = await call('POST', '/api/self/v1/maas/models', memberCookie, {
  providerId: ownProviderId,
  modelId: `batch12-own/${runKey}`,
  upstreamModelId: `batch12-model-b-${runKey}`,
  name: { zh: `Batch12 Own Model ${runKey}` }
});
if (ownModel.status !== 201 || !ownModel.json['data']?.['id']) {
  fail(`own model create: ${ownModel.status}`);
}
const ownModelId = ownModel.json['data']?.['id'] ?? '';
const ownModelUpdated = await call(
  'POST',
  `/api/self/v1/maas/models/update?id=${ownModelId}`,
  memberCookie,
  { displayName: `Batch12 Own Model Renamed ${runKey}` }
);
if (
  ownModelUpdated.status !== 200 ||
  ownModelUpdated.json['data']['displayName'] !== `Batch12 Own Model Renamed ${runKey}`
) {
  fail(`own model update: ${ownModelUpdated.status}`);
}
const ownModelsListed = await call('GET', '/api/self/v1/maas/models', memberCookie);
if (!(ownModelsListed.json['data'] ?? []).some((m) => m['id'] === ownModelId)) {
  fail('own model list does not contain the created row');
}

// A preference needs a usable binding — the admin puts an enabled manual
// route (mock provider, credentialed) on the member's own model, then the
// member's personal preference resolves end to end.
const ownRoute = await call('POST', `/api/v1/models/routes?id=${ownModelId}`, cookie, {
  providerId: ownProviderId,
  upstreamModelId: `batch12-model-b-${runKey}`
});
if (ownRoute.status !== 201 || !ownRoute.json['data']?.['id']) {
  fail(`own model route: ${ownRoute.status} ${JSON.stringify(ownRoute.json)}`);
}
const ownRouteId = ownRoute.json['data']?.['id'] ?? '';
const preference = await call(
  'POST',
  '/api/self/v1/runtime/model-preference/update',
  memberCookie,
  {
    modelScope: 'personal',
    defaultModelId: `batch12-own/${runKey}`,
    defaultModelName: `Batch12 Own Model Renamed ${runKey}`
  }
);
if (
  preference.status !== 200 ||
  preference.json['data']['defaultModelId'] !== `batch12-own/${runKey}` ||
  preference.json['data']['modelScope'] !== 'personal'
) {
  fail(`model preference: ${preference.status} ${JSON.stringify(preference.json)}`);
}
const preferenceRead = await call(
  'GET',
  '/api/self/v1/runtime/model-preference?modelScope=personal',
  memberCookie
);
if (
  preferenceRead.status !== 200 ||
  preferenceRead.json['data']?.['defaultModelId'] !== `batch12-own/${runKey}`
) {
  fail(`model preference read-back: ${preferenceRead.status}`);
}

// ================= cleanup =================
await call('POST', `/api/v1/model-routes/delete?routeId=${ownRouteId}`, cookie, {});
await call('POST', `/api/self/v1/maas/models/delete?id=${ownModelId}`, memberCookie, {});
await call('POST', `/api/self/v1/maas/providers/delete?id=${ownProviderId}`, memberCookie, {});
await call('POST', `/api/v1/users/delete?id=${memberId}`, cookie, {});
await call('POST', `/api/v1/models/delete?id=${modelId}`, cookie, {});
await call('POST', `/api/v1/model-providers/delete?id=${providerId}`, cookie, {});
const providersAfter = await call('GET', '/api/v1/model-providers', cookie);
if ((providersAfter.json['data'] ?? []).some((p) => p['id'] === providerId)) {
  fail('provider cleanup: row still listed after delete');
}
mock.close();

if (failures > 0) {
  console.error(`P19 batch 12: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 12: model-catalog write surface against ${url} (run ${runKey})`);
