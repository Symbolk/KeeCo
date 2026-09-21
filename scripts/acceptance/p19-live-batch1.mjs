// P19 acceptance batch 1 — LIVE STACK verification of the authenticated read
// surface. Logs in with the development smoke administrator against a real
// KeeCo assembly (PostgreSQL identity + catalog + session guard) and asserts
// every endpoint below answers its exact expected status with parseable
// JSON. Exit 0 means every assertion held.
//
//   KEECO_P19_PASSWORD=<dev smoke admin password> \
//     node scripts/acceptance/p19-live-batch1.mjs \
//       --url http://127.0.0.1:4312 --email smoke-admin@keeco.local
//
// The stack under test: keeco-postgres-1 (compose dev database, migrations
// applied through the latest), one gateway process serving the built client
// bundle, config derived from config/local.yaml. The password arrives via
// the environment so acceptance commands recorded in the ledger never carry
// credential material.

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4312');
const email = flag('email', 'smoke-admin@keeco.local');
// globalThis indirection: the eslint script scope whitelists specific Node
// globals only, and this keeps the harness dependency-free either way.
const httpFetch = globalThis.fetch;
const password = process.env['KEECO_P19_PASSWORD'];
if (!password) {
  console.error('KEECO_P19_PASSWORD is required (dev smoke administrator password)');
  process.exit(2);
}

/** The batch: static-path endpoints of the authenticated surface. */
const READS = [
  ['GET', '/api/center/v1/me'],
  ['GET', '/api/center/v1/settings/asr'],
  ['GET', '/api/public/v1/branding'],
  ['GET', '/api/public/v1/login-config'],
  ['GET', '/api/self/v1/asr-preference'],
  ['GET', '/api/self/v1/collaboration-runs'],
  ['GET', '/api/self/v1/collaborations'],
  ['GET', '/api/self/v1/conversion-jobs'],
  ['GET', '/api/self/v1/core-memory'],
  ['GET', '/api/self/v1/maas/models'],
  ['GET', '/api/self/v1/maas/providers'],
  ['GET', '/api/self/v1/matter-stats'],
  ['GET', '/api/self/v1/matters'],
  ['GET', '/api/self/v1/models'],
  ['GET', '/api/self/v1/notifications'],
  ['GET', '/api/self/v1/profile'],
  ['GET', '/api/v1/agents'],
  ['GET', '/api/v1/agents/candidates/evidence'],
  ['GET', '/api/v1/identity/roles-governance'],
  ['GET', '/api/v1/me'],
  ['POST', '/api/v1/memory-workbench/graph'],
  ['POST', '/api/v1/memory-workbench/items/list'],
  ['POST', '/api/v1/memory-workbench/plugin/health'],
  ['GET', '/api/v1/model-grants'],
  ['GET', '/api/v1/model-providers'],
  ['GET', '/api/v1/models'],
  ['GET', '/api/v1/service-accounts/governance'],
  ['POST', '/api/v1/tags/list'],
  ['GET', '/api/v1/workflows'],
  ['GET', '/api/v1/workflows/authorization-mode']
];

/** Minimal shape spot-checks for flagship surfaces (beyond status+JSON). */
const SHAPES = {
  'GET /api/center/v1/me': (b) => typeof b['id'] === 'string' && b['id'] !== '',
  'POST /api/v1/tags/list': (b) => Array.isArray(b['data']),
  'GET /api/v1/models': (b) => Array.isArray(b['data'] ?? b['models'] ?? []),
  'GET /api/v1/service-accounts/governance': (b) => Array.isArray(b['overview']),
  'GET /api/self/v1/matters': (b) => Array.isArray(b['data'] ?? b['matters'] ?? [])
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
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // status assertions still apply; shape checks are skipped for non-JSON
  }
  return { status: response.status, json, cookie: response.headers.get('set-cookie') };
}

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};

// Login IS the acceptance of POST /api/v1/auth/login for this batch.
const login = await call('POST', '/api/v1/auth/login', null, { email, password });
if (login.status !== 200 || !login.cookie) {
  fail(`login: expected 200 + session cookie, got ${login.status}`);
  process.exit(1);
}
const cookie = login.cookie.split(';')[0];

for (const [method, path] of READS) {
  const key = `${method} ${path}`;
  const result = await call(method, path, cookie, method === 'POST' ? {} : undefined);
  if (result.status !== 200) {
    fail(`${key}: expected 200, got ${result.status}`);
    continue;
  }
  if (!result.json) {
    fail(`${key}: 200 but body is not JSON`);
    continue;
  }
  const shape = SHAPES[key];
  if (shape && !shape(result.json)) fail(`${key}: shape spot-check failed`);
}

// Logout with a DEDICATED second session so the batch session survives the
// run order: the acceptance of POST /api/center/v1/auth/logout.
const second = await call('POST', '/api/v1/auth/login', null, { email, password });
if (second.status === 200 && second.cookie) {
  const out = await call('POST', '/api/center/v1/auth/logout', second.cookie.split(';')[0]);
  if (out.status !== 200) fail(`logout: expected 200, got ${out.status}`);
} else {
  fail('logout: second login failed');
}

if (failures > 0) {
  console.error(`P19 batch 1: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 1: ${READS.length + 2} endpoints accepted against ${url}`);
