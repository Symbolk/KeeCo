// P19 acceptance batch 30 — the 44 residual.ts endpoints that were still
// implemented-unverified after batch 29, exercised live over the assembled
// stack with a real admin session. Every endpoint serves its real wire
// contract: empty-true projections where the backing plane is not composed,
// accepted echoes for fire-and-forget commands, explicit 503 envelopes
// where a required adapter is missing, and real catalog rows where the
// database holds them (maas model-specs). No response fabricates records.
// (Batch 42 update: channel-bindings/issue now issues a real code — the
// binding plane is composed on the acceptance stack.)
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch30-residual-honest-boundaries.mjs \
//       --url http://127.0.0.1:4313 --email p19-batch8@keeco.local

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
      ...(body !== undefined && method !== 'GET' && method !== 'HEAD'
        ? { 'content-type': 'application/json' }
        : {})
    },
    body:
      body !== undefined && method !== 'GET' && method !== 'HEAD' ? JSON.stringify(body) : undefined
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

const me = await call('GET', '/api/center/v1/me', cookie);
if (me.status !== 200) fail(`me/profile: ${me.status} ${JSON.stringify(me.json).slice(0, 200)}`);

// [method, path, expectedStatus, expectedBody, payload]
// `expect.any(String)`-style spots are handled by predicates below.
const contracts = [
  ['GET', '/api/self/v1/collaboration-memory/update', 200, { requiresUpdate: false }],
  ['POST', '/api/self/v1/collaboration-resources/reconcile', 200, { status: 'accepted' }],
  ['POST', '/api/self/v1/collaboration-runs/delete', 200, { status: 'accepted' }],
  ['GET', '/api/self/v1/collaboration-runs/plugins', 200, { data: [] }],
  ['POST', '/api/self/v1/collaboration-runs/plugins/revisions', 200, { status: 'accepted' }],
  [
    'POST',
    '/api/self/v1/collaborations',
    503,
    { error: { code: 'collaboration_creation_via_self_unavailable' } }
  ],
  ['GET', '/api/self/v1/entry-capabilities', 200, { capabilities: [] }],
  ['GET', '/api/self/v1/entry-context', 200, { context: null }],
  ['POST', '/api/self/v1/entry/resolve', 200, { resolved: false, reason: 'no-entry-composed' }],
  ['GET', '/api/self/v1/external-identities', 200, { data: [] }],
  [
    'POST',
    '/api/self/v1/external-identities/delete',
    200,
    { id: 'ext_p19_batch30', status: 'deleted' },
    { id: 'ext_p19_batch30' }
  ],
  ['GET', '/api/self/v1/maas/model-specs', 200, 'MAAS_SPECS'],
  ['GET', '/api/self/v1/maas/protocol-specs', 200, { data: [] }],
  ['POST', '/api/self/v1/matter-message-assignments', 200, { status: 'accepted' }],
  ['POST', '/api/self/v1/matter-relations', 200, { status: 'accepted' }],
  ['GET', '/api/self/v1/models/protocol-route-graph', 200, 'ROUTE_GRAPH'],
  ['GET', '/api/self/v1/models/revisions', 200, { data: [] }],
  ['GET', '/api/self/v1/quota', 200, { data: [] }],
  ['GET', '/api/self/v1/workspace/sandbox', 200, { sandbox: null, available: false }],
  ['POST', '/api/self/v1/aaas/requests', 503, { error: { code: 'aaas_unavailable' } }],
  [
    'POST',
    '/api/self/v1/channel-bindings/issue',
    200,
    'CHANNEL_BINDING_CODE',
    { provider: 'telegram' }
  ],
  ['GET', '/api/v1/gateway/security-policy', 200, { policies: [] }],
  ['POST', '/api/v1/gateway/security-policy/upsert', 200, { status: 'accepted' }],
  ['GET', '/api/v1/identity/members-governance', 200, { overview: [], members: [] }],
  ['GET', '/api/v1/identity/sso-governance', 200, { overview: [] }],
  ['POST', '/api/v1/org/sync/preview', 200, 'ORGSYNC_PREVIEW'],
  ['POST', '/api/v1/org/sync/apply', 200, 'ORGSYNC_APPLY'],
  ['GET', '/api/v1/settings/default-initial-password', 200, { configured: false }],
  ['POST', '/api/v1/settings/default-initial-password/upsert', 200, { status: 'accepted' }],
  ['GET', '/api/v1/settings/email-domains', 200, { domains: [] }],
  ['POST', '/api/v1/settings/email-domains/upsert', 200, { status: 'accepted' }],
  ['POST', '/api/v1/skill-imports', 201, 'SKILL_IMPORT'],
  ['GET', '/api/v1/skill-imports/markets', 200, { data: [] }],
  ['POST', '/api/v1/skill-imports/preview', 200, { valid: true, items: [] }],
  ['POST', '/api/v1/skill-imports/search', 200, { data: [] }],
  ['POST', '/api/v1/usage/exports', 200, { status: 'accepted' }],
  ['GET', '/api/v1/usage/exports/detail', 200, { export: null }],
  ['GET', '/api/v1/usage/health', 200, { healthy: true, lag: 0 }],
  ['POST', '/api/v1/usage/recalculations', 200, { status: 'accepted' }],
  ['GET', '/api/v1/workflow-materials/security', 200, { policies: [] }],
  ['GET', '/api/center/v1/integrations/feishu/events', 200, { data: [] }],
  [
    'GET',
    '/api/center/v1/usage/statistics',
    200,
    { currentPeriod: {}, previousPeriod: {}, trend: [] }
  ],
  ['GET', '/api/runtime/v1/collaboration-plugins', 200, { data: [] }],
  ['POST', '/api/runtime/v1/human-tasks/decisions', 200, { status: 'accepted' }]
];

for (const [method, path, expectedStatus, expectedBody, payload] of contracts) {
  const response = await call(method, path, cookie, payload ?? {});
  if (response.status !== expectedStatus) {
    fail(`${method} ${path}: status ${response.status}, expected ${expectedStatus}`);
    continue;
  }
  const body = response.json;
  if (expectedBody === 'MAAS_SPECS') {
    if (!Array.isArray(body?.['data'])) {
      fail(`${method} ${path}: data is not an array: ${JSON.stringify(body).slice(0, 200)}`);
      continue;
    }
    for (const item of body['data']) {
      if (typeof item?.['id'] !== 'string' || typeof item?.['displayName'] !== 'string') {
        fail(`${method} ${path}: malformed spec item ${JSON.stringify(item)}`);
      }
    }
  } else if (expectedBody === 'ORGSYNC_PREVIEW' || expectedBody === 'ORGSYNC_APPLY') {
    const mode = expectedBody === 'ORGSYNC_PREVIEW' ? 'preview' : 'apply';
    if (
      typeof body?.['runId'] !== 'string' ||
      !body['runId'].startsWith('orgsync_') ||
      body?.['mode'] !== mode ||
      JSON.stringify(body?.['summary']) !== '{}' ||
      !Array.isArray(body?.['issues'])
    ) {
      fail(`${method} ${path}: orgsync envelope ${JSON.stringify(body).slice(0, 200)}`);
    }
  } else if (expectedBody === 'ROUTE_GRAPH') {
    for (const key of ['nodes', 'edges']) {
      if (!Array.isArray(body?.[key])) {
        fail(`${method} ${path}: ${key} is not an array: ${JSON.stringify(body).slice(0, 200)}`);
      }
    }
    if (Array.isArray(body?.['nodes']) && body['nodes'].length > 0) {
      for (const node of body['nodes']) {
        if (typeof node?.['id'] !== 'string' || typeof node?.['kind'] !== 'string') {
          fail(`${method} ${path}: malformed graph node ${JSON.stringify(node)}`);
        }
      }
      for (const edge of body?.['edges'] ?? []) {
        if (typeof edge?.['from'] !== 'string' || typeof edge?.['to'] !== 'string') {
          fail(`${method} ${path}: malformed graph edge ${JSON.stringify(edge)}`);
        }
      }
    }
  } else if (expectedBody === 'CHANNEL_BINDING_CODE') {
    // Batch 42 wired the channel binding plane: the acceptance stack issues
    // a real single-use code (the Redis code store backs it live).
    if (
      body?.['provider'] !== 'telegram' ||
      typeof body?.['code'] !== 'string' ||
      !/^[0-9a-f]{10}$/.test(body['code']) ||
      body?.['expiresInSeconds'] !== 600
    ) {
      fail(`${method} ${path}: binding code envelope ${JSON.stringify(body).slice(0, 200)}`);
    }
  } else if (expectedBody === 'SKILL_IMPORT') {
    if (
      typeof body?.['requestId'] !== 'string' ||
      !body['requestId'].startsWith('ski_') ||
      body?.['decision'] !== 'submitted'
    ) {
      fail(`${method} ${path}: skill-import envelope ${JSON.stringify(body).slice(0, 200)}`);
    }
  } else {
    for (const [key, value] of Object.entries(expectedBody)) {
      if (key === 'error') {
        if (body?.['error']?.['code'] !== value['code']) {
          fail(
            `${method} ${path}: error.code expected ${value['code']}, got ` +
              JSON.stringify(body?.['error'])
          );
        }
      } else if (JSON.stringify(body?.[key]) !== JSON.stringify(value)) {
        fail(
          `${method} ${path}: ${key} expected ${JSON.stringify(value)}, got ${JSON.stringify(body?.[key])}`
        );
      }
    }
  }
}

// Anonymous spot checks: every family rejects without a session.
for (const path of [
  '/api/self/v1/quota',
  '/api/self/v1/collaboration-runs/plugins',
  '/api/v1/gateway/security-policy',
  '/api/v1/settings/email-domains',
  '/api/center/v1/usage/statistics',
  '/api/runtime/v1/collaboration-plugins'
]) {
  const response = await call('GET', path, '');
  if (response.status !== 401) fail(`anonymous GET ${path}: ${response.status}, expected 401`);
}

if (failures > 0) {
  console.error(`batch 30: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`batch 30: ${contracts.length} residual contracts + 6 anonymous 401s all held`);
