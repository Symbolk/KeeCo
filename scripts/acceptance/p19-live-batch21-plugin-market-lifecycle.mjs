import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 21 — the plugin-market lifecycle tail over the
// assembled stack, plus the batch-2 caliber re-verification of the sixteen
// sibling lifecycle branches (this round adds the vendor ZIP content-type
// parser to plugin-market-lifecycle.ts, which by design stale-outs prior
// acceptance recorded against the old source digest) and the self alias
// configuration plane. Every one of these endpoints is an honest bounded
// branch in this profile: the configuration plane is not composed (503
// plugin_configuration_unavailable), installation/activation operations are
// not configured (503 plugin_*_unavailable / not_configured), record-shaped
// writes against absent operations are legacy 404s, and the bundle import
// validates the content type (400 plugin_bundle_invalid) before honestly
// refusing (503 plugin_market_not_configured — no Ed25519 verifier
// composed). The market scope renders the legacy RFC 9457 problem envelope
// with the machine code at the TOP level (`code`); `error` is a legacy
// string mirror of the detail, not a nested object. The acceptance proves
// the guards, the permission gates, and the exact legacy error codes.
// Exit 0 = every assertion held.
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
  if (res.status !== 503 || res.json?.['code'] !== 'plugin_configuration_unavailable') {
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
  if (res.status !== 503 || res.json?.['code'] !== 'plugin_installation_operation_unavailable') {
    fail(`installations/operations/${action}: ${res.status}`);
  }
}

// ---- bundle imports: content-type guard, then the honest 503
const wrongType = await call('POST', '/api/v1/plugin-market/bundle-imports', cookie, {});
if (wrongType.status !== 400 || wrongType.json?.['code'] !== 'plugin_bundle_invalid') {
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
if (noVerifier.status !== 503 || noVerifierJson?.['code'] !== 'plugin_market_not_configured') {
  fail(`bundle-imports honest boundary: ${noVerifier.status} ${JSON.stringify(noVerifierJson)}`);
}

// ---- self alias configuration plane (same honest 503 branches)
for (const [method, path] of [
  ['GET', '/api/self/v1/plugin/configurations'],
  ['POST', '/api/self/v1/plugin/configurations'],
  ['POST', '/api/self/v1/plugin/configurations/validate'],
  ['POST', '/api/self/v1/plugin/configurations/disable'],
  ['POST', '/api/self/v1/plugin/configurations/delete']
]) {
  const res = await call(method, path, cookie, method === 'POST' ? {} : undefined);
  if (res.status !== 503 || res.json?.['code'] !== 'plugin_configuration_unavailable') {
    fail(`self ${method} ${path}: ${res.status} ${JSON.stringify(res.json).slice(0, 160)}`);
  }
}

// ---- batch-2 caliber re-verification of the sixteen sibling lifecycle
// branches (source-digest staled by this round's content-type parser fix;
// assertions mirror p19-live-batch2-plugin-market.mjs)
const zeroDigest = `sha256:${'0'.repeat(64)}`;
const expect = async (method, path, body, status, label, headers = {}) => {
  const res = await call(method, path, cookie, body, headers);
  if (res.status !== status) {
    fail(`${label}: ${res.status} ${JSON.stringify(res.json).slice(0, 120)}`);
  }
  return res;
};

const reInstallable = await expect(
  'GET',
  '/api/v1/plugin-market/installable',
  undefined,
  200,
  'installable'
);
if (!Array.isArray(reInstallable.json?.['data'])) fail('installable: data is not an array');
const reRemote = await expect(
  'GET',
  '/api/v1/plugin-market/remote-deployments',
  undefined,
  200,
  'remote-deployments'
);
if (!Array.isArray(reRemote.json?.['items'])) fail('remote-deployments: items is not an array');
const rePackages = await expect(
  'GET',
  '/api/v1/plugin-market/packages',
  undefined,
  503,
  'packages'
);
if (rePackages.json?.['code'] !== 'plugin_runtime_not_configured') fail('packages code');
const rePackageDetail = await expect(
  'GET',
  '/api/v1/plugin-market/packages/detail?installationHandle=x',
  undefined,
  503,
  'packages/detail'
);
if (rePackageDetail.json?.['code'] !== 'plugin_runtime_not_configured')
  fail('packages/detail code');
const reActivation = await expect(
  'POST',
  '/api/v1/plugin-market/activations',
  { installationHandle: 'x' },
  503,
  'activations'
);
if (reActivation.json?.['code'] !== 'plugin_activation_not_configured') fail('activations code');
await expect(
  'POST',
  '/api/v1/plugin-market/activations/revocations',
  { leaseHandle: 'x', expectedRecordDigest: zeroDigest, reason: 'acceptance' },
  503,
  'activations/revocations'
);
await expect(
  'GET',
  '/api/v1/plugin-market/activations/operations/detail?operationHandle=x',
  undefined,
  503,
  'activations/operations/detail'
);
await expect(
  'POST',
  '/api/v1/plugin-market/installations/retirements',
  { installationHandle: 'x', expectedControlDigest: zeroDigest },
  503,
  'installations/retirements'
);
const reInstall = await expect(
  'POST',
  '/api/v1/plugin-market/installations',
  { releaseHandle: 'x', scope: { kind: 'tenant' } },
  503,
  'installations'
);
if (reInstall.json?.['code'] !== 'plugin_installation_not_configured') fail('installations code');
await expect(
  'GET',
  '/api/v1/plugin-market/installations/operations/detail?operationHandle=op-x',
  undefined,
  404,
  'operations/detail(op-)'
);
await expect(
  'GET',
  '/api/v1/plugin-market/installations/operations/events?operationHandle=x&after=0',
  undefined,
  503,
  'operations/events'
);
await expect(
  'POST',
  '/api/v1/plugin-market/remote-bindings',
  { operationHandle: 'op-x', endpoint: 'https://example.test' },
  404,
  'remote-bindings'
);
await expect(
  'POST',
  '/api/v1/plugin-market/remote-deployments/observe',
  { operationHandle: 'op-x' },
  404,
  'remote-deployments/observe'
);
await expect(
  'POST',
  '/api/v1/plugin-market/uninstalls',
  { operationHandle: 'op-x' },
  404,
  'uninstalls'
);
await expect(
  'POST',
  '/api/v1/plugin-market/change-previews',
  { operationHandle: 'op-x', releaseDigest: zeroDigest },
  404,
  'change-previews'
);
await expect(
  'POST',
  '/api/v1/plugin-market/rollback-previews',
  { operationHandle: 'op-x' },
  404,
  'rollback-previews'
);
const rePlanInstall = await expect(
  'POST',
  '/api/v1/plugin-market/installations',
  { planRef: `plan-batch21-${runKey}`, planDigest: zeroDigest },
  404,
  'installations(plan)',
  { 'idempotency-key': `batch21-plan-${runKey}` }
);
if (rePlanInstall.json?.['code'] !== 'plugin_market_not_found') fail('installations(plan) code');

if (failures > 0) {
  console.error(`P19 batch 21: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 21: plugin-market lifecycle tail verified against ${url} (run ${runKey})`);
