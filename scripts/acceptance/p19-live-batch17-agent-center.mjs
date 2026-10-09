import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 17 — the agent-center residual/long-tail surface over
// the assembled stack: the catalog list reads (agents/releases/grants answer
// honest pages), the retired favorite route 404s, releases-grants writes
// answer the accepted receipt, grants/update 404s an unknown grant, grants/upgrade
// schedules, and launch + sandbox-package install answer the documented
// bounded 503 (execution plane / sandbox fleet adapter not composed).
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch17-agent-center.mjs \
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

// ---- catalog reads: honest pages
for (const path of ['/api/v1/agent-center/agents', '/api/v1/agent-center/releases']) {
  const res = await call('GET', path, cookie);
  if (res.status !== 200 || !Array.isArray(res.json?.['data'])) fail(`${path}: ${res.status}`);
}
const grants = await call('GET', '/api/v1/agent-center/grants', cookie);
if (grants.status !== 200 || !Array.isArray(grants.json?.['data'])) {
  fail(`grants list: ${grants.status}`);
}

// ---- retired favorite route and write receipts
const favorite = await call('POST', '/api/self/v1/agent-center/agents/favorite/update', cookie, {
  agentId: `batch17-${runKey}`,
  favorite: true
});
if (favorite.status !== 404) fail(`retired favorite route: ${favorite.status}`);
const releaseGrant = await call('POST', '/api/v1/agent-center/releases/grants', cookie, {
  releaseId: `batch17-${runKey}`
});
if (releaseGrant.status !== 200 || releaseGrant.json?.['status'] !== 'accepted') {
  fail(`releases/grants: ${releaseGrant.status}`);
}

// ---- grants write pair: unknown id 404s honestly; upgrade schedules
const grantUpdate = await call('POST', '/api/v1/agent-center/grants/update', cookie, {
  id: `grant_absent_${runKey}`,
  enabled: false
});
if (grantUpdate.status !== 404) fail(`grants/update unknown: ${grantUpdate.status}`);
const grantUpgrade = await call('POST', '/api/v1/agent-center/grants/upgrade', cookie, {
  id: `grant_absent_${runKey}`
});
if (grantUpgrade.status !== 200 || grantUpgrade.json?.['status'] !== 'upgrade_scheduled') {
  fail(`grants/upgrade: ${grantUpgrade.status}`);
}

// ---- honest boundaries: execution plane / sandbox fleet not composed
const launch = await call('POST', '/api/self/v1/agent-center/agents/launch', cookie, {
  agentId: `batch17-${runKey}`
});
if (launch.status !== 503 || launch.json?.['error']?.['code'] !== 'agent_launch_unavailable') {
  fail(`agents/launch honest boundary: ${launch.status}`);
}
const install = await call('POST', '/api/v1/agent-center/sandbox-packages/install', cookie, {
  packageKey: `batch17-${runKey}`
});
if (
  install.status !== 503 ||
  install.json?.['error']?.['code'] !== 'sandbox_package_install_unavailable'
) {
  fail(`sandbox-packages/install honest boundary: ${install.status}`);
}

if (failures > 0) {
  console.error(`P19 batch 17: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 17: agent-center surface verified against ${url} (run ${runKey})`);
