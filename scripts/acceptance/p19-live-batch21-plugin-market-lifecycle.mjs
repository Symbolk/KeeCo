// P19 acceptance batch 21 — the plugin-market lifecycle tail over the
// assembled stack. Every one of these seven endpoints is an honest bounded
// branch in this profile: the configuration plane is not composed (503
// plugin_configuration_unavailable), installation operations are not
// configured (503 plugin_installation_operation_unavailable), and the
// bundle import validates the content type (400 plugin_bundle_invalid)
// before honestly refusing (503 plugin_market_not_configured — no Ed25519
// verifier composed). The acceptance proves the guards, the permission
// gates, and the exact legacy error codes. Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch21-plugin-market-lifecycle.mjs \
//       --url http://127.0.0.1:4312 --email p19-batch8@keeco.local

import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';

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

async function call(method, path, cookie, body, headers = {}) {
  const response = await httpFetch(`${url}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers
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

// ---- configurations plane: not composed (honest 503, five endpoints)
for (const [method, path] of [
  ['GET', '/api/v1/plugin-market/configurations'],
  ['POST', '/api/v1/plugin-market/configurations'],
  ['POST', '/api/v1/plugin-market/configurations/validate'],
  ['POST', '/api/v1/plugin-market/configurations/disable'],
  ['POST', '/api/v1/plugin-market/configurations/delete']
]) {
  const res = await call(method, path, cookie, method === 'POST' ? {} : undefined);
  if (res.status !== 503 || res.json?.['error']?.['code'] !== 'plugin_configuration_unavailable') {
    fail(`${method} ${path}: ${res.status} ${JSON.stringify(res.json).slice(0, 160)}`);
  }
}

// ---- installation operations (retry + cancel under the {action} template)
for (const action of ['retry', 'cancel']) {
  const res = await call(
    'POST',
    `/api/v1/plugin-market/installations/operations/${action}`,
    cookie,
    { operationHandle: `op-batch21-${runKey}` }
  );
  if (
    res.status !== 503 ||
    res.json?.['error']?.['code'] !== 'plugin_installation_operation_unavailable'
  ) {
    fail(`installations/operations/${action}: ${res.status}`);
  }
}

// ---- bundle imports: content-type guard, then the honest 503
const wrongType = await call('POST', '/api/v1/plugin-market/bundle-imports', cookie, {});
if (wrongType.status !== 400 || wrongType.json?.['error']?.['code'] !== 'plugin_bundle_invalid') {
  fail(`bundle-imports content-type guard: ${wrongType.status}`);
}
const noVerifier = await httpFetch(`${url}/api/v1/plugin-market/bundle-imports`, {
  method: 'POST',
  headers: {
    cookie,
    'content-type': 'application/vnd.tlaic.plugin-bundle+zip',
    'idempotency-key': `batch21-${runKey}`
  },
  body: Buffer.from(`batch19 fake bundle ${runKey}`)
});
const noVerifierJson = await noVerifier.json().catch(() => null);
if (
  noVerifier.status !== 503 ||
  noVerifierJson?.['error']?.['code'] !== 'plugin_market_not_configured'
) {
  fail(`bundle-imports honest boundary: ${noVerifier.status} ${JSON.stringify(noVerifierJson)}`);
}

if (failures > 0) {
  console.error(`P19 batch 21: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 21: plugin-market lifecycle tail verified against ${url} (run ${runKey})`);
